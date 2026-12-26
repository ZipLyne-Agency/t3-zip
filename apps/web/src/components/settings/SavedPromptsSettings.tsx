// T3 Zip: manage reusable saved prompts in Settings.
import {
  removeSavedPrompt,
  restoreSavedPrompt,
  sameSavedPrompts,
  savedPromptPreview,
  upsertSavedPrompt,
} from "@t3tools/client-runtime/saved-prompts";
import {
  DEFAULT_SAVED_PROMPTS,
  MAX_SAVED_PROMPTS,
  type SavedPromptSetting,
} from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { SavedPromptEditorDialog } from "../chat/ComposerSavedPrompts";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

export function SavedPromptsRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["savedPrompts"]);
  const savedPrompts = settings.savedPrompts ?? DEFAULT_SAVED_PROMPTS;
  const readLatestPrompts = useStableCallback(() => savedPrompts);
  const atLimit = savedPrompts.length >= MAX_SAVED_PROMPTS;

  const [editorState, setEditorState] = useState<
    | { readonly mode: "create" }
    | { readonly mode: "edit"; readonly prompt: SavedPromptSetting }
    | null
  >(null);

  const handleSave = (input: {
    readonly id?: string | undefined;
    readonly title: string;
    readonly prompt: string;
  }) => {
    if (mixed) return;
    const next = upsertSavedPrompt(readLatestPrompts(), input);
    updateSettings({ savedPrompts: [...next] });
  };

  const handleDelete = (item: SavedPromptSetting, index: number) => {
    if (mixed) return;
    const next = removeSavedPrompt(readLatestPrompts(), item.id);
    updateSettings({ savedPrompts: [...next] });
    toastManager.add({
      type: "info",
      title: gt`Removed "${{ title: item.title }}"`,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          const restored = restoreSavedPrompt(readLatestPrompts(), item, index);
          updateSettings({ savedPrompts: [...restored] });
        },
      },
    });
  };

  return (
    <>
      <SettingsRow
        serverScoped
        settingKeys={["savedPrompts"]}
        {...searchableSetting("saved-prompts")}
        control={
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={mixed || atLimit}
            onClick={() => setEditorState({ mode: "create" })}
          >
            <PlusIcon className="size-3.5" />
            <T>New Prompt</T>
          </Button>
        }
        resetAction={
          !mixed && sameSavedPrompts(savedPrompts, DEFAULT_SAVED_PROMPTS) ? null : (
            <SettingResetButton
              ariaLabel={gt`Reset saved prompts to default`}
              onClick={() => updateSettings({ savedPrompts: [...DEFAULT_SAVED_PROMPTS] })}
            />
          )
        }
      >
        {mixed ? (
          <div className="rounded-lg border border-dashed border-border/80 px-3 py-3 text-xs text-muted-foreground">
            <T>Select one environment to edit saved prompts, or reset all to defaults.</T>
          </div>
        ) : savedPrompts.length === 0 ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-border/80 px-3 py-3 text-xs text-muted-foreground">
            <span>
              <T>No saved prompts yet</T>
            </span>
          </div>
        ) : (
          <div className="max-h-80 space-y-1.5 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {savedPrompts.map((item, index) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-foreground">{item.title}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {savedPromptPreview(item.prompt, 120)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={gt`Edit "${{ title: item.title }}"`}
                    onClick={() => setEditorState({ mode: "edit", prompt: item })}
                  >
                    <PencilIcon className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={gt`Delete "${{ title: item.title }}"`}
                    onClick={() => handleDelete(item, index)}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SettingsRow>

      {editorState ? (
        <SavedPromptEditorDialog
          key={editorState.mode === "edit" ? editorState.prompt.id : "new"}
          open
          initialPrompt={editorState.mode === "edit" ? editorState.prompt : null}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setEditorState(null);
          }}
          onSave={handleSave}
        />
      ) : null}
    </>
  );
}
