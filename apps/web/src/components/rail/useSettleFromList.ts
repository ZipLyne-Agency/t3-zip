import { msg } from "gt-react";

import { useThreadActions } from "../../hooks/useThreadActions";
import { m } from "../../i18n/messages";
import { reportThreadActionFailure } from "../tabs/useThreadMuteActions";
import { useOpenTab, type ThreadTabEntry } from "../tabs/useThreadTabs";

/**
 * Settles a thread from a list row: asks first, then moves on to the next thread, then settles.
 * Undo (mod+z or the toast) reopens the thread when it was the open one. Shared by the thread
 * column and the rail's own Done list, so both behave the same.
 */
export function useSettleFromList() {
  const openTab = useOpenTab();
  const { settleThread, confirmSettle } = useThreadActions();
  return async (
    tab: ThreadTabEntry,
    options: {
      /** The thread is the one open now, so Undo opens it again. */
      readonly wasOpen: boolean;
      /** Opens the next thread in the list; runs only once the settle is confirmed. */
      readonly moveOn: () => void;
    },
  ) => {
    // Ask before moving to the next thread, so Cancel leaves you where you were.
    if (!(await confirmSettle([tab.ref]))) return;
    options.moveOn();
    const result = await settleThread(tab.ref, {
      automationsConfirmed: true,
      ...(options.wasOpen ? { onUndone: () => void openTab(tab) } : {}),
    });
    reportThreadActionFailure(m(msg("Failed to settle thread")), result);
  };
}
