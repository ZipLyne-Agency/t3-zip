import type { PgClient } from "@effect/sql-pg/PgClient";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Drizzle from "@alchemy.run/drizzle";
import * as Planetscale from "@alchemy.run/planetscale";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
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
          clusterSize: "PS_320",
          migrations: { dir: schema.out, table: "relay_migrations" },
          replicas: 2,
        }).pipe(RemovalPolicy.retain())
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
 * Hyperdrive's cap on connections to the origin. A shared server sets
 * `RELAY_EXTERNAL_DATABASE_CONNECTION_LIMIT` below the runtime role's own connection limit, so
 * Hyperdrive never opens more than the server lets that role hold.
 */
const OriginConnectionLimit = Config.Int("RELAY_EXTERNAL_DATABASE_CONNECTION_LIMIT").pipe(
  Config.withDefault(40),
);
// Created in the PlanetScale dashboard on prod's main branch; Alchemy has no resource for it.
// A dedicated bouncer runs off the primary node, so pooling no longer competes with Postgres for CPU.
const RELAY_DEDICATED_PGBOUNCER = "relay";

export const RelayHyperdrive = Effect.gen(function* () {
  const { stage } = yield* Alchemy.Stack;
  const { runtimeRole } = yield* PlanetscaleDatabase;
  return yield* Cloudflare.Hyperdrive.Connection("RelayHyperdrive", {
    // Through PgBouncer: direct connections cap Hyperdrive at Postgres's max_connections (100).
    // PlanetScale routes `user|bouncer` on port 6432 to that dedicated bouncer.
    // T3 Zip: an external database has no PlanetScale bouncer, so Hyperdrive uses its origin as is.
    origin: !("pooledOrigin" in runtimeRole)
      ? runtimeRole.origin
      : relayDatabaseMode(stage) === "shared-database"
        ? Output.map(runtimeRole.pooledOrigin, (origin) => ({
            ...origin,
            user: `${origin.user}|${RELAY_DEDICATED_PGBOUNCER}`,
          }))
        : runtimeRole.pooledOrigin,
    caching: {
      disabled: true,
    },
    originConnectionLimit: yield* OriginConnectionLimit,
  });
});
