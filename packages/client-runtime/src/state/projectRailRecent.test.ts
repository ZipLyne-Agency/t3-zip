import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { recentRailProjectKeys } from "./projectRailRecent.ts";

const NOW = Date.parse("2026-12-24T14:00:00.000Z");
const ago = (hours: number) => DateTime.formatIso(DateTime.makeUnsafe(NOW - hours * 3_600_000));
const mac = EnvironmentId.make("mac");
const vps = EnvironmentId.make("vps");
const ref = (environmentId: EnvironmentId, id: string) => ({
  environmentId,
  projectId: ProjectId.make(id),
});

describe("recentRailProjectKeys", () => {
  it("counts what the user wrote in the past 24 hours, on any machine the project is on", () => {
    const groups = ["yesterday", "older", "agent", "never", "old-server"].map((key) => ({
      projectKey: key,
      memberProjectRefs: [ref(mac, key), ref(vps, key)],
    }));
    const recent = recentRailProjectKeys(
      groups,
      [
        // Past midnight but inside 24 hours, on the project's second machine.
        {
          ...ref(vps, "yesterday"),
          latestUserMessageAt: ago(23.9),
          latestUserAuthoredMessageAt: ago(23.9),
        },
        {
          ...ref(mac, "older"),
          latestUserMessageAt: ago(24.1),
          latestUserAuthoredMessageAt: ago(24.1),
        },
        // An agent posted an hour ago; the user has not written since last week.
        {
          ...ref(mac, "agent"),
          latestUserMessageAt: ago(1),
          latestUserAuthoredMessageAt: ago(168),
        },
        { ...ref(mac, "never"), latestUserMessageAt: ago(1), latestUserAuthoredMessageAt: null },
        { ...ref(mac, "old-server"), latestUserMessageAt: ago(1) },
      ],
      NOW,
    );
    expect([...recent]).toEqual(["yesterday", "old-server"]);
  });
});
