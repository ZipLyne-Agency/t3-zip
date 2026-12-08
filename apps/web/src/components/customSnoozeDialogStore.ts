import { create } from "zustand";

export type SnoozeChoice = { readonly snoozedUntil: string };
/** Muting and project snoozes pick their end time with the same controls as snoozing. */
export type CustomTimePurpose = "snooze" | "mute" | "project";
type Request = {
  readonly purpose: CustomTimePurpose;
  readonly resolve: (choice: SnoozeChoice | null) => void;
};

export const useCustomSnoozeRequest = create<{ request: Request | null }>(() => ({
  request: null,
}));

export function requestCustomSnooze(
  purpose: CustomTimePurpose = "snooze",
): Promise<SnoozeChoice | null> {
  useCustomSnoozeRequest.getState().request?.resolve(null);
  return new Promise((resolve) =>
    useCustomSnoozeRequest.setState({ request: { purpose, resolve } }),
  );
}

export function finishCustomSnooze(choice: SnoozeChoice | null) {
  const request = useCustomSnoozeRequest.getState().request;
  useCustomSnoozeRequest.setState({ request: null });
  request?.resolve(choice);
}
