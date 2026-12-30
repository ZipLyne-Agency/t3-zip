import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthAccessWriteScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { GuestShareId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  GUEST_AUTO_SEND_DURATIONS_MS,
  type ThreadGuestMessage,
  type ThreadGuestShare,
} from "@t3tools/contracts/guestShare";
import * as Atom from "effect/reactivity/Atom";
import { type M, msg, n, part, plural, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { useDeadlinePassed } from "../../lib/clock";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { GUEST_PENDING_BUBBLE_CLASS_NAME, GuestMessageName } from "./guestMessageStyle";
import { formatMessageTimestamp } from "@t3tools/shared/messageTimestamp";

const NO_GUEST_SHARE_ATOM = Atom.make<ThreadGuestShare | null>(null);

function guestShareAtom(ref: ScopedThreadRef) {
  let previous: ThreadGuestShare | null = null;
  return Atom.make((get) => {
    const next =
      get(environmentThreadDetails.quietThreadAtom(ref))?.projection.thread.guestShare ?? null;
    // The thread record is replaced on unrelated updates; only share changes matter here.
    if (JSON.stringify(next) !== JSON.stringify(previous)) previous = next;
    return previous;
  });
}

export function useThreadGuestShare(threadRef: ScopedThreadRef | null): ThreadGuestShare | null {
  const shareAtom = useMemo(
    () => (threadRef === null ? NO_GUEST_SHARE_ATOM : guestShareAtom(threadRef)),
    [threadRef],
  );
  return useAtomValue(shareAtom);
}

function alertOnFailure(failureTitle: string, result: AtomCommandResult<unknown, unknown>, m: M) {
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    const error = squashAtomCommandFailure(result);
    Dialog.alert(failureTitle, errorDisplayMessage(error, m) ?? m(msg("Try again.")));
  }
}

/** Asks, then ends the thread's guest link. */
export function useStopGuestSharing(onStopped?: (threadRef: ScopedThreadRef) => void) {
  const gt = useGT();
  const m = useMessages();
  const closeGuestShare = useAtomCommand(threadEnvironment.closeGuestShare, "stop guest sharing");
  const [busy, setBusy] = useState(false);
  const stopSharing = ({ environmentId, threadId }: ScopedThreadRef, shareId: GuestShareId) =>
    Dialog.confirm({
      title: gt`Stop sharing?`,
      message: gt`The guest loses access and the link stops working.`,
      confirmText: gt`Stop sharing`,
      destructive: true,
      onConfirm: () => {
        if (busy) return;
        setBusy(true);
        void closeGuestShare({ environmentId, input: { threadId, shareId } }).then((result) => {
          setBusy(false);
          if (result._tag === "Success") onStopped?.({ environmentId, threadId });
          alertOnFailure(gt`Could not stop sharing`, result, m);
        });
      },
    });
  return { stopSharing, busy };
}

/**
 * Owner controls for a guest link, above the composer: who the link is for and a way to stop
 * sharing. Links are created from the thread's menu, see `ThreadGuestShareSheet`. Waiting
 * messages show in the feed, see `ThreadGuestPendingMessage`.
 */
export function ThreadGuestShareBar(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly canOperateThread: boolean;
}) {
  const { threadRef } = props;
  const gt = useGT();
  const m = useMessages();
  const share = useThreadGuestShare(threadRef);
  const { stopSharing, busy: stoppingShare } = useStopGuestSharing();
  const setGuestAutoSend = useAtomCommand(
    threadEnvironment.setGuestAutoSend,
    "stop guest auto-send",
  );
  const [stoppingAutoSend, setStoppingAutoSend] = useState(false);
  const autoSendUntil = share?.autoSendUntil ?? null;
  // The server keeps an expired link so waiting messages stay resolvable; the label flips when
  // it expires. Both read right on the first render, so a deadline already past never flashes.
  const linkExpired = useDeadlinePassed(deadlineMs(share?.expiresAt ?? null));
  const autoSendEnded = useDeadlinePassed(deadlineMs(autoSendUntil));
  if (threadRef === null || !share) return null;

  const disabled = stoppingShare || stoppingAutoSend || !props.canOperateThread;
  const autoSending = autoSendUntil !== null && !autoSendEnded && !linkExpired;
  const stopAutoSend = () => {
    if (disabled) return;
    setStoppingAutoSend(true);
    void setGuestAutoSend({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, shareId: share.id, autoSendUntil: null },
    }).then((result) => {
      setStoppingAutoSend(false);
      alertOnFailure(gt`Could not stop auto-send`, result, m);
    });
  };

  return (
    <View className="px-4 pb-2">
      <View className="flex-row items-center gap-2">
        <SymbolView name="person.2" size={12} tintColorClassName="accent-foreground-muted" />
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
          {linkExpired
            ? gt`Guest link expired`
            : share.guestName === null
              ? gt`Guest link active`
              : gt`${{ guestName: share.guestName }} is a guest`}
        </Text>
        <Button
          label={gt`Stop sharing`}
          tone="text"
          disabled={disabled}
          onPress={() => stopSharing(threadRef, share.id)}
        />
      </View>
      {autoSending ? (
        <View className="flex-row items-center gap-2">
          <SymbolView name="clock" size={12} tintColorClassName="accent-foreground-muted" />
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
            {gt`Auto-sending until ${{ time: formatMessageTimestamp(autoSendUntil) }}`}
          </Text>
          <Button
            label={gt`Stop auto-send`}
            tone="text"
            disabled={disabled}
            onPress={stopAutoSend}
          />
        </View>
      ) : null}
    </View>
  );
}

/**
 * One guest message waiting at the end of the feed until the owner sends or dismisses it. Sent
 * ones then show in the feed as user messages with the guest's name.
 */
export function ThreadGuestPendingMessage(props: {
  readonly threadRef: ScopedThreadRef;
  readonly guestName: string;
  readonly message: ThreadGuestMessage;
  readonly bubbleMaxWidth: number | `${number}%`;
  /** The feed's own attachment rendering, so the owner sees the files before Send. */
  readonly renderAttachments: (attachments: ReadonlyArray<ChatAttachment>) => ReactNode;
}) {
  const m = useMessages();
  const { threadRef, guestName, message } = props;
  const gt = useGT();
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  // Auto-send widens what the link gives the guest, so it takes the scope creating one does.
  const canAutoSend = useEnvironmentScope(threadRef.environmentId, AuthAccessWriteScope);
  const share = useThreadGuestShare(threadRef);
  // Auto-send needs a live link; the server refuses it once the link has expired.
  const linkExpired = useDeadlinePassed(deadlineMs(share?.expiresAt ?? null));
  const resolveGuestMessage = useAtomCommand(
    threadEnvironment.resolveGuestMessage,
    "resolve guest message",
  );
  const setGuestAutoSend = useAtomCommand(
    threadEnvironment.setGuestAutoSend,
    "start guest auto-send",
  );
  // One request at a time: a second tap while the first is in flight would double-send.
  const [busy, setBusy] = useState(false);

  const resolve = async (decision: "send" | "dismiss") => {
    if (busy) return false;
    setBusy(true);
    const result = await resolveGuestMessage({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        guestMessageId: message.id,
        decision,
        creationSource: "mobile",
      },
    });
    setBusy(false);
    alertOnFailure(
      decision === "send" ? gt`Could not send guest message` : gt`Could not dismiss guest message`,
      result,
      m,
    );
    return result._tag === "Success";
  };

  /** Sends this message, then the guest's next ones go out without asking until the time. */
  const sendAndAutoSend = async (choiceId: string) => {
    if (share === null) return;
    const durationMs = GUEST_AUTO_SEND_DURATIONS_MS.find((ms) => String(ms) === choiceId);
    if (choiceId !== "link" && durationMs === undefined) return;
    if (!(await resolve("send"))) return;
    const result = await setGuestAutoSend({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        shareId: share.id,
        autoSendUntil:
          durationMs === undefined
            ? share.expiresAt
            : new Date(Date.now() + durationMs).toISOString(),
      },
    });
    alertOnFailure(gt`Could not turn on auto-send`, result, m);
  };
  const autoSendActions = [
    ...GUEST_AUTO_SEND_DURATIONS_MS.map((durationMs) => ({
      id: String(durationMs),
      title: autoSendTitle(gt, durationMs),
    })),
    { id: "link", title: gt`Until the link ends` },
  ];

  return (
    <View className="items-end pb-5">
      <GuestMessageName name={guestName} />
      <View className={GUEST_PENDING_BUBBLE_CLASS_NAME} style={{ maxWidth: props.bubbleMaxWidth }}>
        {message.text ? (
          <Text selectable className="text-base text-foreground">
            {message.text}
          </Text>
        ) : null}
        {props.renderAttachments(message.attachments ?? [])}
      </View>
      {canOperate ? (
        <View className="mt-1.5 flex-row gap-2">
          <Button
            label={gt`Dismiss`}
            tone="secondary"
            accessibilityLabel={gt`Dismiss message from ${{ guestName }}`}
            disabled={busy}
            onPress={() => void resolve("dismiss")}
          />
          <Button
            label={gt({ context: "verb, button" })`Send`}
            tone="primary"
            accessibilityLabel={gt`Send message from ${{ guestName }}`}
            disabled={busy}
            onPress={() => void resolve("send")}
          />
          {canAutoSend && share !== null && !linkExpired ? (
            <Menu
              title={gt`Send, then auto-send for`}
              actions={autoSendActions}
              onPressAction={({ nativeEvent }) => void sendAndAutoSend(nativeEvent.event)}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Send and auto-send ${{ guestName }}'s next messages`}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                className="min-h-[44px] flex-row items-center justify-center gap-1.5 self-start rounded-full bg-secondary px-5 active:opacity-70 android:min-h-[48px]"
              >
                <Text className="font-t3-medium text-secondary-foreground">
                  {gt({ context: "button that sends now and keeps sending" })`Auto-send`}
                </Text>
                <SymbolView
                  name="chevron.down"
                  size={12}
                  tintColorClassName="accent-secondary-foreground"
                />
              </Pressable>
            </Menu>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Epoch ms for an ISO deadline; `null` (and an unparseable time) never passes. */
function deadlineMs(iso: string | null): number | null {
  return iso === null ? null : Date.parse(iso);
}

function autoSendTitle(gt: ReturnType<typeof useGT>, durationMs: number): string {
  const minutes = Math.round(durationMs / 60_000);
  return minutes < 60
    ? gt`${{ minutes }} minutes`
    : gt`${plural({ hours: minutes / 60 }, { one: part`${n} hour`, other: part`${n} hours` })}`;
}
