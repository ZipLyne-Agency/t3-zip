import type { PgClient } from "@effect/sql-pg/PgClient";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Drizzle from "@alchemy.run/drizzle";
import * as Planetscale from "@alchemy.run/planetscale";
import * as Alchemy from "alchemy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import { relayDatabaseMode } from "./dbConfig.ts";

export class RelayDb extends Context.Service<
  RelayDb,
  EffectPgDatabase & {
    readonly $client: PgClient;
  }
>()("t3code-relay/db/RelayDb") {}

export class RelayTransactions extends Context.Service<
  RelayTransactions,
  {
    readonly withTransaction: RelayDb["Service"]["$client"]["withTransaction"];
  }
>()("t3code-relay/db/RelayTransactions") {
  static readonly layer = Layer.effect(
    RelayTransactions,
    Effect.gen(function* () {
      const db = yield* RelayDb;
      return RelayTransactions.of({
        withTransaction: db.$client.withTransaction,
      });
    }),
  );
}

/**
 * External Postgres used instead of PlanetScale when `RELAY_EXTERNAL_DATABASE_URL` is set; its
 * migrations run from `scripts/migrate-external-database.ts`. With
 * `RELAY_EXTERNAL_DATABASE_VPC_SERVICE_ID`, Hyperdrive reaches it through that Workers VPC
 * service and the URL's host and port are ignored.
 */
const ExternalDatabaseUrl = Config.Redacted("RELAY_EXTERNAL_DATABASE_URL").pipe(Config.option);
const ExternalDatabaseVpcServiceId = Config.String("RELAY_EXTERNAL_DATABASE_VPC_SERVICE_ID").pipe(
  Config.option,
);

export const externalDatabaseOrigin = (
  url: Redacted.Redacted<string>,
  vpcServiceId: Option.Option<string> = Option.none(),
): Cloudflare.Hyperdrive.Origin => {
  const parsed = new URL(Redacted.value(url));
  const scheme = parsed.protocol.replace(/:$/, "");
  if (scheme !== "postgres" && scheme !== "postgresql") {
    throw new Error(`RELAY_EXTERNAL_DATABASE_URL must be a postgres URL, got "${scheme}:"`);
  }
  const credentials = {
    scheme: scheme as "postgres" | "postgresql",
    database: decodeURIComponent(parsed.pathname.replace(/^\//, "")),
    user: decodeURIComponent(parsed.username),
    password: Redacted.make(decodeURIComponent(parsed.password)),
  };
  if (Option.isSome(vpcServiceId)) {
    return { ...credentials, serviceId: vpcServiceId.value };
  }
  return {
    ...credentials,
    host: parsed.hostname,
    ...(parsed.port ? { port: Number(parsed.port) } : {}),
  };
};

export const PlanetscaleDatabase = Effect.gen(function* () {
  const external = yield* ExternalDatabaseUrl;
  if (Option.isSome(external)) {
    const origin = externalDatabaseOrigin(external.value, yield* ExternalDatabaseVpcServiceId);
    return {
      branch: undefined,
      database: { name: origin.database },
      runtimeRole: { origin },
    };
  }
  const { stage } = yield* Alchemy.Stack;
  const schema = yield* Drizzle.Schema("RelaySchema", {
    schema: "./src/persistence/schema.ts",
    out: "./migrations/postgres",
    dialect: "postgres",
  });

  const mode = relayDatabaseMode(stage);
  const database =
    mode === "shared-database"
      ? yield* Planetscale.PostgresDatabase("RelayPostgresDatabase", {
          name: "t3coderelay",
          region: { slug: "us-west" },
          clusterSize: "PS_640",
          migrations: { dir: schema.out, table: "relay_migrations" },
          replicas: 2,
        }).pipe(RemovalPolicy.protect())
      : yield* Planetscale.PostgresDatabase.ref("RelayPostgresDatabase", {
          stage: "prod",
        });
  const branch =
    mode === "stage-branch"
      ? yield* Planetscale.PostgresBranch("RelayPostgresBranch", {
          database,
          migrations: { dir: schema.out, table: "relay_migrations" },
        })
      : undefined;

  const runtimeRole = yield* Planetscale.PostgresRole("RelayPostgresRuntimeRole", {
    database,
    ...(branch ? { branch } : {}),
    inheritedRoles: ["pg_read_all_data", "pg_write_all_data"],
  });

  return { branch, database, runtimeRole };
});

/**
 * T3 Zip: a shared external server sets `RELAY_EXTERNAL_DATABASE_CONNECTION_LIMIT` below the
 * runtime role's own connection limit, so Hyperdrive never opens more than the server lets that
 * role hold. Unset, the upstream limit applies.
 */
const OriginConnectionLimitOverride = Config.Int("RELAY_EXTERNAL_DATABASE_CONNECTION_LIMIT").pipe(
  Config.option,
);

export const RelayHyperdrive = Effect.gen(function* () {
  const { stage } = yield* Alchemy.Stack;
  const { runtimeRole } = yield* PlanetscaleDatabase;
  return yield* Cloudflare.Hyperdrive.Connection("RelayHyperdrive", {
    // Hyperdrive pools connections itself, so a PgBouncer in front of Postgres only adds work.
    // Hyperdrive opens every connection the limit allows, and Postgres burns more CPU per query
    // as backends grow: 150 cost ~10 points of CPU on PS-320. Hyperdrive splits the limit across
    // its regional pools, and at 80 the busiest pool (16) queued clients at peak on PS-640.
    origin: runtimeRole.origin,
    caching: {
      disabled: true,
    },
    originConnectionLimit: Option.getOrElse(yield* OriginConnectionLimitOverride, () =>
      relayDatabaseMode(stage) === "shared-database" ? 120 : 40,
    ),
  });
});
