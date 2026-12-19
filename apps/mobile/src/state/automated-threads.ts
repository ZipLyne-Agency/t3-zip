import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { createAutomatedThreadKeysAtom } from "@t3tools/client-runtime/state/thread-automations";
import { useMemo } from "react";

import { serverEnvironment } from "./server";

const automatedThreadKeysAtom = createAutomatedThreadKeysAtom({
  label: "mobile-automated-thread-keys",
  tasks: (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
});

/** T3 Zip: the threads with an automation turned on, by `scopedThreadKey`. */
export function useAutomatedThreadKeys(
  threads: ReadonlyArray<Pick<EnvironmentThreadShell, "environmentId">>,
): ReadonlySet<string> {
  const environmentIds = [...new Set(threads.map((thread) => thread.environmentId))].sort();
  const keys = useAtomValue(automatedThreadKeysAtom(environmentIds.join("\n")));
  return useMemo(() => new Set(keys === "" ? [] : keys.split("\n")), [keys]);
}
