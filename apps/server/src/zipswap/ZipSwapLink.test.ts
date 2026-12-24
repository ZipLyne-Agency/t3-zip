import { assert, describe, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { UsageLimitSourceSnapshot } from "@t3tools/contracts/providerUsageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ZipSwapLink from "./ZipSwapLink.ts";

const services = Layer.merge(NodeServices.layer, NodeCrypto.layerSecureRandom);
const claude = ProviderDriverKind.make("claudeAgent");
const now = "2026-12-23T10:00:30Z";

const account = (
  id: string,
  overrides: Partial<ZipSwapLink.ZipSwapAccount> = {},
): ZipSwapLink.ZipSwapAccount => ({
  id,
  email: `${id}@example.com`,
  name: `Account ${id}`,
  plan: "Max",
  active: false,
  next: false,
  blocked: false,
  trusted: true,
  readAt: "2026-12-23T10:00:00Z",
  windows: [
    { label: "5h", kind: "session", usedPercent: 40, resetsAt: "2026-12-23T12:00:00Z" },
    { label: "Fable", kind: "other", usedPercent: 130 },
  ],
  ...overrides,
});

const status = (
  accounts: ReadonlyArray<ZipSwapLink.ZipSwapAccount>,
  results: ZipSwapLink.ZipSwapStatus["results"] = [],
): ZipSwapLink.ZipSwapStatus => ({
  version: 1,
  updatedAt: now,
  providers: [{ provider: "claude", autoSwitch: true, accounts }],
  results,
});

const both = [
  account("1", { active: true }),
  account("2", { next: true }),
  account("3", { blocked: true, switchProblem: "At its limit." }),
];

const encodeStatus = Schema.encodeEffect(Schema.fromJsonString(ZipSwapLink.ZipSwapStatus));
const decodeRequest = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const decodeSource = Schema.decodeSync(UsageLimitSourceSnapshot);

const setup = Effect.fnUntraced(function* (initial?: ZipSwapLink.ZipSwapStatus) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped();
  const requests = path.join(directory, "requests");
  yield* fs.makeDirectory(requests);
  const written = yield* Queue.unbounded<string>();
  // Renamed into place, as ZipSwap writes it.
  const writeAt = Effect.fnUntraced(function* (
    updatedAt: string,
    value: ZipSwapLink.ZipSwapStatus,
  ) {
    const next = path.join(directory, "next");
    yield* fs.writeFileString(next, yield* encodeStatus({ ...value, updatedAt }));
    yield* fs.rename(next, path.join(directory, "status.json"));
  });
  const write = Effect.fnUntraced(function* (value: ZipSwapLink.ZipSwapStatus) {
    yield* writeAt(DateTime.formatIso(yield* DateTime.now), value);
  });
  if (initial !== undefined) yield* write(initial);
  const link = yield* ZipSwapLink.make(directory).pipe(
    Effect.provideService(FileSystem.FileSystem, {
      ...fs,
      rename: (from, to) =>
        fs.rename(from, to).pipe(Effect.andThen(Queue.offer(written, to)), Effect.asVoid),
    }),
  );
  /** The next request, read and removed as ZipSwap does. */
  const take = Effect.gen(function* () {
    const file = yield* Queue.take(written);
    const request = yield* decodeRequest(yield* fs.readFileString(file));
    yield* fs.remove(file);
    return { name: path.basename(file), request };
  });
  return { link, write, writeAt, waiting: fs.readDirectory(requests), take };
});

it("lists accounts without their emails", () => {
  const source = ZipSwapLink.zipSwapSource(status(both))!;
  decodeSource(source);
  assert.notInclude(JSON.stringify(source), "@example.com");
  assert.equal(source.checkedAt, "2026-12-23T10:00:00Z");
  assert.deepEqual(
    source.quotaAccounts?.map(({ label, zipSwap }) => [label, zipSwap]),
    [
      ["Account 1", { driver: claude, active: true, next: false, limited: false }],
      ["Account 2", { driver: claude, active: false, next: true, limited: false }],
      [
        "Account 3",
        {
          driver: claude,
          active: false,
          next: false,
          limited: true,
          switchProblem: "At its limit.",
        },
      ],
    ],
  );
  assert.deepEqual(
    source.quotaAccounts?.[0]?.windows.map(({ label, usedPercent }) => [label, usedPercent]),
    [
      ["Session", 40],
      ["Fable", 100],
    ],
  );
  assert.isNull(ZipSwapLink.zipSwapSource(null));
  assert.isNull(ZipSwapLink.zipSwapSource(status([])));
});

describe("ZipSwapLink", () => {
  it.live("asks ZipSwap to switch and waits for its answer", () =>
    Effect.gen(function* () {
      const folder = yield* setup();
      yield* folder.write(status(both));
      const answerWith = (ok: boolean, message?: string) =>
        Effect.gen(function* () {
          const { name, request } = yield* folder.take;
          assert.equal(name, `${request.id}.json`);
          assert.match(request.at!, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
          assert.include(request, {
            kind: "switch",
            provider: "claude",
            email: "2@example.com",
            accountID: "2",
          });
          yield* folder.write(
            status(both, [
              { id: request.id!, ok, ...(message === undefined ? {} : { message }), at: now },
            ]),
          );
        });
      const ask = folder.link.switchAccount({ driver: claude, accountId: "claude:2" });
      yield* Effect.all([ask, answerWith(true)], { concurrency: 2 });
      const [refused] = yield* Effect.all(
        [Effect.flip(ask), answerWith(false, "ZipSwap is busy.")],
        { concurrency: 2 },
      );
      assert.equal(refused.detail, "ZipSwap is busy.");
      assert.deepEqual(yield* folder.waiting, []);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live("refuses a switch ZipSwap would refuse, without asking it", () =>
    Effect.gen(function* () {
      const folder = yield* setup();
      const ask = (id: string) =>
        folder.link.switchAccount({ driver: claude, accountId: id }).pipe(Effect.flip);
      assert.equal((yield* ask("claude:2")).detail, "ZipSwap isn't running on this computer.");
      yield* folder.write(status(both));
      assert.equal((yield* ask("claude:3")).detail, "At its limit.");
      assert.equal((yield* ask("claude:9")).detail, "This account is no longer saved in ZipSwap.");
      yield* folder.link.switchAccount({ driver: claude, accountId: "claude:1" });
      assert.deepEqual(yield* folder.waiting, []);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live("reports a limit once, and only for the active account", () =>
    Effect.gen(function* () {
      const folder = yield* setup(status(both));
      yield* folder.link.changes.pipe(
        Stream.filter((value) => value !== null),
        Stream.runHead,
      );
      yield* folder.link.reportLimit({ driver: claude, email: "2@example.com" });
      assert.deepEqual(yield* folder.waiting, []);
      yield* folder.link.reportLimit({ driver: claude, email: "1@Example.com" });
      yield* folder.link.reportLimit({ driver: claude, email: "1@example.com" });
      assert.lengthOf(yield* folder.waiting, 1);
      assert.include((yield* folder.take).request, { kind: "limit", provider: "claude" });
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live("ignores a file ZipSwap left behind", () =>
    Effect.gen(function* () {
      const folder = yield* setup();
      yield* folder.writeAt("2026-12-01T10:00:00Z", status(both));
      const refused = yield* folder.link
        .switchAccount({ driver: claude, accountId: "claude:2" })
        .pipe(Effect.flip);
      assert.equal(refused.detail, "ZipSwap isn't running on this computer.");
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});
