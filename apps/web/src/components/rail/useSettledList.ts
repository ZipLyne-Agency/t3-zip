import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { sortSettledThreads } from "@t3tools/client-runtime/state/thread-sort";
import type { OlderSettledScope } from "@t3tools/client-runtime/state/threads";
import { useState } from "react";

import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";

const SETTLED_PAGE_SIZE = 30;

/**
 * T3 Zip: the settled threads of some scopes, latest first, a page at a time. Older ones load only
 * while the list is open. The rail's Set Aside panel and a project's Settled bar share it.
 */
export function useSettledList(input: {
  readonly scopes: ReadonlyArray<OlderSettledScope>;
  /** Every thread this client holds in those scopes, in any state. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** The settled ones among `threads`. */
  readonly settled: ReadonlyArray<EnvironmentThreadShell>;
  readonly open: boolean;
}) {
  const [visibleCount, setVisibleCount] = useState(SETTLED_PAGE_SIZE);
  const shelf = useOlderSettledShelf({ scopes: input.scopes, expanded: input.open, visibleCount });
  const listed = sortSettledThreads([...input.settled]).filter(shelf.isListed);
  useOlderSettledShelfGrowth(shelf, listed);
  const unloaded = shelf.unloadedCount(input.threads);
  return {
    threads: listed.slice(0, visibleCount),
    count: input.settled.length + unloaded,
    hasMore: listed.length > visibleCount || unloaded > 0,
    loading: shelf.loading,
    failed: shelf.failed,
    retry: shelf.retry,
    showMore: () => setVisibleCount((count) => count + SETTLED_PAGE_SIZE),
  };
}
