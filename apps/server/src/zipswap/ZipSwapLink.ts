/**
 * T3 Zip: talks to ZipSwap, the Mac app that holds the Claude and Codex sign-ins. ZipSwap writes
 * `status.json` and T3 Zip leaves requests in `requests/`; no token or key passes through. The
 * Swift side is `T3Link.swift` in the ZipSwap repository, so change the file format in both.
 */
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import {
  type ServerProviderUsageWindow,
  type UsageLimitSourceQuotaAccount,
  type UsageLimitSourceSnapshot,
  ZIPSWAP_SOURCE_ID,
  ZipSwapError,
  type ZipSwapSwitchAccountInput,
} from "@t3tools/contracts/providerUsageLimits";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as NodeOS from "node:os";

const CLAUDE = ProviderDriverKind.make("claudeAgent");
const CODEX = ProviderDriverKind.make("codex");

const LinkedProvider = Schema.Literals(["claude", "codex"]);

const LinkedWindow = Schema.Struct({
  label: Schema.String,
  kind: Schema.Literals(["session", "weekly", "other"]),
  usedPercent: Schema.Finite,
  resetsAt: Schema.optional(Schema.String),
});

const LinkedAccount = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.String,
  plan: Schema.String,
  active: Schema.Boolean,
  next: Schema.Boolean,
  blocked: Schema.Boolean,
  /** The reading is recent enough to act on. */
  trusted: Schema.Boolean,
  switchProblem: Schema.optional(Schema.String),
  readAt: Schema.optional(Schema.String),
  windows: Schema.Array(LinkedWindow),
});
export type ZipSwapAccount = typeof LinkedAccount.Type;

export const ZipSwapStatus = Schema.Struct({
  version: Schema.Literal(1),
  updatedAt: Schema.String,
  providers: Schema.Array(
    Schema.Struct({
      provider: LinkedProvider,
      autoSwitch: Schema.Boolean,
      /** When the default sign-in last moved to the active account. */
      switchedAt: Schema.optional(Schema.String),
      accounts: Schema.Array(LinkedAccount),
    }),
  ),
  results: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      ok: Schema.Boolean,
      message: Schema.optional(Schema.String),
      at: Schema.String,
    }),
  ),
});
export type ZipSwapStatus = typeof ZipSwapStatus.Type;

const decodeStatus = Schema.decodeUnknownEffect(Schema.fromJsonString(ZipSwapStatus));

const ZipSwapRequest = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["switch", "limit"]),
  provider: LinkedProvider,
  email: Schema.String,
  /** The account to switch to; a limit report names only the email. */
  accountID: Schema.optional(Schema.String),
  at: Schema.String,
});
const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(ZipSwapRequest));

const MAX_STATUS_BYTES = 256 * 1024;
export const ZIPSWAP_POLL_INTERVAL = Duration.seconds(3);
/** Without ZipSwap on this Mac there is nothing to follow closely. */
const ABSENT_POLL_INTERVAL = Duration.seconds(60);
/** ZipSwap writes at least once a minute while it runs. */
const HEARTBEAT_LIMIT_MS = 150_000;
/** Counted in looks, so a Mac that slept does not lose the accounts when it wakes. */
const QUIET_LOOKS = HEARTBEAT_LIMIT_MS / Duration.toMillis(ZIPSWAP_POLL_INTERVAL);
const RESULT_POLL_INTERVAL = Duration.millis(500);
/** ZipSwap drops a switch request it could not start within a minute. */
const SWITCH_TIMEOUT = Duration.seconds(45);
const LIMIT_REPORT_INTERVAL_MS = 60_000;

const driverOf = (provider: typeof LinkedProvider.Type) => (provider === "claude" ? CLAUDE : CODEX);

const sameEmail = (left: string | undefined, right: string | undefined) =>
  left !== undefined && left !== "" && left.toLowerCase() === right?.toLowerCase();

export function zipSwapProvider(status: ZipSwapStatus | null, driver: ProviderDriverKind) {
  return status?.providers.find(({ provider }) => driverOf(provider) === driver);
}

/** ZipSwap's reading of one sign-in, matched by email. */
export function zipSwapAccount(
  status: ZipSwapStatus | null,
  driver: ProviderDriverKind,
  email: string | undefined,
) {
  return zipSwapProvider(status, driver)?.accounts.find((account) =>
    sameEmail(account.email, email),
  );
}

const WINDOW_LABELS = { session: "Session", weekly: "Weekly" } as const;

/** ZipSwap's accounts as a usage limit source. The email shows only when an account has no name. */
export function zipSwapSource(status: ZipSwapStatus | null): UsageLimitSourceSnapshot | null {
  if (status === null) return null;
  const quotaAccounts = status.providers.flatMap(({ provider, accounts }) =>
    accounts.flatMap((account): UsageLimitSourceQuotaAccount[] => {
      const label = account.name.trim() || account.email.trim();
      if (!account.id.trim() || !label) return [];
      return [
        {
          id: `${provider}:${account.id}`,
          label,
          windows: account.windows.flatMap(
            (window, index): UsageLimitSourceQuotaAccount["windows"][number][] => {
              const windowLabel =
                window.kind === "other" ? window.label.trim() : WINDOW_LABELS[window.kind];
              if (!windowLabel) return [];
              const kind: ServerProviderUsageWindow["kind"] = window.kind;
              return [
                {
                  id: `${window.kind}:${index}`,
                  kind,
                  label: windowLabel,
                  usedPercent: Math.min(100, Math.max(0, window.usedPercent)),
                  ...(window.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }),
                },
              ];
            },
          ),
          zipSwap: {
            driver: driverOf(provider),
            active: account.active,
            next: account.next && !account.active,
            limited: account.blocked,
            ...(account.active || account.switchProblem === undefined
              ? {}
              : { switchProblem: account.switchProblem }),
          },
        },
      ];
    }),
  );
  if (quotaAccounts.length === 0) return null;
  // The heartbeat says only that ZipSwap runs, so the time shown is the newest reading's.
  const readTimes = status.providers.flatMap(({ accounts }) =>
    accounts.flatMap(({ readAt }) => (readAt === undefined ? [] : [readAt])),
  );
  const checkedAt = readTimes.reduce(
    (latest, at) => (Date.parse(at) > Date.parse(latest) ? at : latest),
    readTimes[0] ?? status.updatedAt,
  );
  return {
    id: ZIPSWAP_SOURCE_ID,
    kind: "http",
    label: "ZipSwap",
    checkedAt,
    accounts: [],
    quotaAccounts,
  };
}

/** ZipSwap's date parser takes whole seconds only. */
const requestTime = Effect.map(DateTime.now, (now) => `${DateTime.formatIso(now).slice(0, 19)}Z`);

export class ZipSwapLink extends Context.Service<
  ZipSwapLink,
  {
    /** Null while ZipSwap is not installed or not running. */
    readonly current: Effect.Effect<ZipSwapStatus | null>;
    /** The current status, then each change to its accounts. */
    readonly changes: Stream.Stream<ZipSwapStatus | null>;
    /** Asks ZipSwap to make an account the default sign-in, and waits for it to answer. */
    readonly switchAccount: (input: ZipSwapSwitchAccountInput) => Effect.Effect<void, ZipSwapError>;
    /** Tells ZipSwap a turn stopped at its active account's limit. */
    readonly reportLimit: (input: {
      readonly driver: ProviderDriverKind;
      readonly email: string;
    }) => Effect.Effect<void>;
  }
>()("t3/zipswap/ZipSwapLink") {}

const NOT_RUNNING = "ZipSwap isn't running on this computer.";

/** Follows the folder ZipSwap shares. `directory` is where it lives. */
export const make = Effect.fn("ZipSwapLink.make")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const statusFile = path.join(directory, "status.json");
  const requests = path.join(directory, "requests");

  const state = yield* SubscriptionRef.make<ZipSwapStatus | null>(null);
  const looking = yield* Semaphore.make(1);
  let seen: { readonly mtimeMs: number; quietLooks: number; status: ZipSwapStatus | null } | null =
    null;

  const publish = (status: ZipSwapStatus | null) =>
    SubscriptionRef.get(state).pipe(
      Effect.flatMap((previous) =>
        // Everything but the heartbeat time.
        JSON.stringify([previous?.providers, previous?.results]) ===
        JSON.stringify([status?.providers, status?.results])
          ? Effect.void
          : SubscriptionRef.set(state, status),
      ),
    );

  /** Reads the status when it changed. Succeeds with whether the file is there. */
  const look = Effect.gen(function* () {
    const info = yield* fs.stat(statusFile).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "File") {
      seen = null;
      yield* publish(null);
      return false;
    }
    const mtimeMs = Option.match(info.value.mtime, {
      onNone: () => 0,
      onSome: (at) => at.getTime(),
    });
    if (seen?.mtimeMs === mtimeMs) {
      seen.quietLooks += 1;
    } else {
      const status: ZipSwapStatus | null =
        Number(info.value.size) > MAX_STATUS_BYTES
          ? null
          : yield* fs.readFileString(statusFile).pipe(
              Effect.flatMap(decodeStatus),
              Effect.catch((cause) =>
                Effect.logWarning("reading ZipSwap's status failed", { cause }).pipe(
                  Effect.as(null),
                ),
              ),
            );
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      // A file left from before ZipSwap quit is old at the first look.
      const old =
        seen === null &&
        status !== null &&
        now - (Date.parse(status.updatedAt) || 0) > HEARTBEAT_LIMIT_MS;
      seen = { mtimeMs, quietLooks: old ? QUIET_LOOKS : 0, status };
    }
    yield* publish(seen.quietLooks >= QUIET_LOOKS ? null : seen.status);
    return true;
  }).pipe(looking.withPermits(1));

  yield* look.pipe(
    Effect.flatMap((present) =>
      Effect.sleep(present ? ZIPSWAP_POLL_INTERVAL : ABSENT_POLL_INTERVAL),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  const writeRequest = Effect.fnUntraced(function* (
    request: Omit<typeof ZipSwapRequest.Type, "id" | "at">,
  ) {
    const id = (yield* random.uuidV4()).toUpperCase();
    const file = path.join(requests, `${id}.json`);
    yield* writeFileStringAtomically({
      filePath: file,
      contents: yield* encodeRequest({ id, at: yield* requestTime, ...request }),
    }).pipe(Effect.provide(context));
    return { id, file };
  });

  const answer = Effect.fnUntraced(function* (id: string) {
    while (true) {
      yield* Effect.sleep(RESULT_POLL_INTERVAL);
      yield* look;
      const result = (yield* SubscriptionRef.get(state))?.results.find((entry) => entry.id === id);
      if (result !== undefined) return result;
    }
  });

  const switching = yield* Semaphore.make(1);
  const switchAccount: ZipSwapLink["Service"]["switchAccount"] = Effect.fn(
    "ZipSwapLink.switchAccount",
  )(function* (input) {
    yield* look;
    const status = yield* SubscriptionRef.get(state);
    if (status === null) return yield* new ZipSwapError({ detail: NOT_RUNNING });
    const provider = zipSwapProvider(status, input.driver);
    const account = provider?.accounts.find(
      ({ id }) => `${provider.provider}:${id}` === input.accountId,
    );
    if (provider === undefined || account === undefined) {
      return yield* new ZipSwapError({ detail: "This account is no longer saved in ZipSwap." });
    }
    if (account.active) return;
    if (account.switchProblem !== undefined) {
      return yield* new ZipSwapError({ detail: account.switchProblem });
    }
    const request = yield* writeRequest({
      kind: "switch",
      provider: provider.provider,
      email: account.email,
      accountID: account.id,
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("asking ZipSwap to switch failed", { cause }).pipe(
          Effect.andThen(new ZipSwapError({ detail: "Could not reach ZipSwap." })),
        ),
      ),
    );
    const result = yield* answer(request.id).pipe(
      Effect.timeoutOption(SWITCH_TIMEOUT),
      // Unread, it must not run later when nobody waits for it.
      Effect.ensuring(fs.remove(request.file, { force: true }).pipe(Effect.ignore)),
    );
    if (Option.isNone(result)) {
      return yield* new ZipSwapError({ detail: "ZipSwap didn't answer. Check it on your Mac." });
    }
    if (!result.value.ok) {
      return yield* new ZipSwapError({
        detail: result.value.message ?? "ZipSwap could not switch accounts.",
      });
    }
  }, switching.withPermits(1));

  const reportedAt = new Map<string, number>();
  const reportLimit: ZipSwapLink["Service"]["reportLimit"] = Effect.fn("ZipSwapLink.reportLimit")(
    function* ({ driver, email }) {
      const provider = zipSwapProvider(yield* SubscriptionRef.get(state), driver);
      const active = provider?.accounts.find((account) => account.active);
      if (provider === undefined || !provider.autoSwitch || !sameEmail(active?.email, email)) {
        return;
      }
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const key = `${provider.provider}:${email.toLowerCase()}`;
      // Every thread on a spent account stops at about the same time.
      if (now - (reportedAt.get(key) ?? -Infinity) < LIMIT_REPORT_INTERVAL_MS) return;
      reportedAt.set(key, now);
      yield* writeRequest({ kind: "limit", provider: provider.provider, email });
    },
    Effect.catch((cause) => Effect.logWarning("telling ZipSwap about a limit failed", { cause })),
  );

  return ZipSwapLink.of({
    current: SubscriptionRef.get(state),
    changes: SubscriptionRef.changes(state),
    switchAccount,
    reportLimit,
  });
});

const absent = ZipSwapLink.of({
  current: Effect.succeed(null),
  changes: Stream.make(null),
  switchAccount: Effect.fn("ZipSwapLink.switchAccount")(function* () {
    return yield* new ZipSwapError({ detail: NOT_RUNNING });
  }),
  reportLimit: Effect.fn("ZipSwapLink.reportLimit")(() => Effect.void),
});

export const layerAbsent = Layer.succeed(ZipSwapLink, absent);

export const layer = Layer.effect(
  ZipSwapLink,
  Effect.gen(function* () {
    // ZipSwap is a Mac app.
    if ((yield* HostProcess.Platform) !== "darwin") return absent;
    const path = yield* Path.Path;
    return yield* make(
      path.join(NodeOS.homedir(), "Library", "Application Support", "ZipSwap", "T3Link"),
    );
  }),
);
