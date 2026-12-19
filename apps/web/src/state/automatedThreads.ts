import { useAtomValue } from "@effect/atom-react";
import { createAutomatedThreadKeysAtom } from "@t3tools/client-runtime/state/thread-automations";
import * as Schema from "effect/Schema";

import { getLocalStorageItem, setLocalStorageItem } from "../hooks/useLocalStorage";
import { useQuietThreadShells } from "./entities";
import { environmentIdsKey } from "./environmentAtomList";
import { serverEnvironment } from "./server";

const storageKey = (environmentId: string) => `t3zip:automated-threads:v1:${environmentId}`;

const automatedThreadKeysAtom = createAutomatedThreadKeysAtom({
  label: "web-automated-thread-keys",
  tasks: (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  // Storage that is full or blocked only costs the head start, so its errors are dropped.
  cache: {
    read: (environmentId) => {
      try {
        return getLocalStorageItem(storageKey(environmentId), Schema.String) ?? "";
      } catch {
        return "";
      }
    },
    write: (environmentId, keys) => {
      try {
        setLocalStorageItem(storageKey(environmentId), keys, Schema.String);
      } catch {
        // See above.
      }
    },
  },
});

/** The threads with an automation turned on, by `scopedThreadKey`. */
export function useAutomatedThreadKeys(): ReadonlySet<string> {
  const threads = useQuietThreadShells();
  const environmentIds = [...new Set(threads.map((thread) => thread.environmentId))].toSorted();
  const keys = useAtomValue(automatedThreadKeysAtom(environmentIdsKey(environmentIds)));
  return new Set(keys === "" ? [] : keys.split("\n"));
}
