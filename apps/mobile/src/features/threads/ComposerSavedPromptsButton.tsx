// T3 Zip: saved prompts picker and editor sheet for the mobile composer.
import { useAtomValue } from "@effect/atom-react";
import {
  filterSavedPrompts,
  insertSavedPromptIntoDraft,
  removeSavedPrompt,
  restoreSavedPrompt,
  savedPromptPreview,
  upsertSavedPrompt,
} from "@t3tools/client-runtime/saved-prompts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_SAVED_PROMPTS,
  MAX_SAVED_PROMPTS,
  type SavedPromptSetting,
} from "@t3tools/contracts/settings";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import type { SheetPage } from "../../components/ui/Sheet.types";
import { SheetFormScrollView } from "../../components/ui/SheetFormScrollView";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { cn } from "../../lib/cn";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

interface EditorDraft {
  readonly id?: string | undefined;
  readonly title: string;
  readonly prompt: string;
}

export function ComposerSavedPromptsButton(props: {
  readonly size?: "regular" | "large";
  readonly environmentId: EnvironmentId;
  readonly draft: string;
  readonly readDraft: () => string;
  readonly onReplaceDraft: (text: string) => void;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { scale } = useAndroidControlSizing();
  const configAtom = serverEnvironment.configValueAtom(props.environmentId);
  const savedPrompts = useAtomValue(
    configAtom,
    (config) => config?.settings.savedPrompts ?? DEFAULT_SAVED_PROMPTS,
  );

  const canEdit = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "update saved prompts",
  });

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<EditorDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undoDelete, setUndoDelete] = useState<{
    readonly item: SavedPromptSetting;
    readonly index: number;
  } | null>(null);

  const iconSize = Math.round((props.size === "large" ? 24 : 20) * scale);
  const filtered = filterSavedPrompts(savedPrompts, query);
  const atLimit = savedPrompts.length >= MAX_SAVED_PROMPTS;
  const hasDraftToSave = props.draft.trim().length > 0;

  const closeSheet = () => {
    setOpen(false);
    setQuery("");
    setEditor(null);
    setError(null);
    setUndoDelete(null);
  };

  const persistPrompts = async (next: ReadonlyArray<SavedPromptSetting>): Promise<boolean> => {
    setSaving(true);
    setError(null);
    const result = await updateSettings({
      environmentId: props.environmentId,
      input: { patch: { savedPrompts: [...next] } },
    });
    setSaving(false);
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      setError(gt`Could not save prompts. Try again.`);
    }
    return false;
  };

  const handleSelect = (item: SavedPromptSetting) => {
    const next = insertSavedPromptIntoDraft(props.readDraft(), item.prompt);
    props.onReplaceDraft(next);
    closeSheet();
  };

  const handleSaveEdit = async () => {
    if (!editor || saving) return;
    const title = editor.title.trim();
    const prompt = editor.prompt.trim();
    if (!title || !prompt) return;
    const next = upsertSavedPrompt(savedPrompts, {
      ...(editor.id ? { id: editor.id } : {}),
      title,
      prompt,
    });
    const ok = await persistPrompts(next);
    if (ok) {
      setEditor(null);
    }
  };

  const handleDelete = async (item: SavedPromptSetting, index: number) => {
    if (saving) return;
    const next = removeSavedPrompt(savedPrompts, item.id);
    const ok = await persistPrompts(next);
    if (ok) {
      setUndoDelete({ item, index });
    }
  };

  const handleUndoDelete = async () => {
    if (!undoDelete || saving) return;
    const restored = restoreSavedPrompt(savedPrompts, undoDelete.item, undoDelete.index);
    const ok = await persistPrompts(restored);
    if (ok) {
      setUndoDelete(null);
    }
  };

  const pages: ReadonlyArray<SheetPage> = editor
    ? [
        {
          key: editor.id ?? "new-saved-prompt",
          title: editor.id ? gt`Edit Saved Prompt` : gt`New Saved Prompt`,
          onBack: () => {
            if (saving) return;
            setEditor(null);
            setError(null);
          },
          confirm: {
            label: gt`Save`,
            disabled:
              saving || editor.title.trim().length === 0 || editor.prompt.trim().length === 0,
            onPress: () => void handleSaveEdit(),
          },
          children: (
            <SheetFormScrollView>
              <View className="gap-4 px-5 pt-2 pb-8">
                <View className="gap-1.5">
                  <Text className="font-t3-medium text-sm text-foreground-muted">{gt`Title`}</Text>
                  <TextInput
                    accessibilityLabel={gt`Title`}
                    placeholder={gt`Slop Audit`}
                    value={editor.title}
                    editable={!saving}
                    onChangeText={(title) => {
                      setEditor((current) => (current ? { ...current, title } : null));
                      setError(null);
                    }}
                    returnKeyType="next"
                  />
                </View>
                <View className="gap-1.5">
                  <Text className="font-t3-medium text-sm text-foreground-muted">{gt`Prompt`}</Text>
                  <TextInput
                    accessibilityLabel={gt`Prompt`}
                    placeholder={gt`Write the prompt you want to reuse`}
                    value={editor.prompt}
                    editable={!saving}
                    onChangeText={(prompt) => {
                      setEditor((current) => (current ? { ...current, prompt } : null));
                      setError(null);
                    }}
                    multiline
                    numberOfLines={6}
                    textAlignVertical="top"
                    style={{ minHeight: 160 }}
                  />
                </View>
                {error ? (
                  <Text
                    accessibilityRole="alert"
                    accessibilityLiveRegion="polite"
                    className="font-sans text-sm text-danger-foreground"
                  >
                    {error}
                  </Text>
                ) : null}
              </View>
            </SheetFormScrollView>
          ),
        },
      ]
    : [];

  return (
    <>
      <Pressable
        accessibilityLabel={gt`Saved Prompts`}
        accessibilityRole="button"
        accessibilityState={{ disabled: props.disabled }}
        disabled={props.disabled}
        onPress={() => setOpen(true)}
        className={cn(
          "size-[44px] items-center justify-center rounded-full active:bg-subtle",
          props.disabled && "opacity-45",
        )}
      >
        <SymbolView
          name="book.closed"
          size={iconSize}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>

      {open ? (
        <Sheet
          title={gt`Saved Prompts`}
          fullHeight
          dismissDisabled={saving}
          pages={pages}
          onClose={closeSheet}
        >
          <SheetFormScrollView>
            <View className="gap-3 px-5 pt-2 pb-8">
              <View className="flex-row items-center gap-2">
                <View className="min-w-0 flex-1">
                  <TextInput
                    accessibilityLabel={gt`Search saved prompts`}
                    placeholder={gt`Search prompts…`}
                    value={query}
                    onChangeText={setQuery}
                    returnKeyType="search"
                  />
                </View>
                {canEdit ? (
                  <Button
                    label={gt`New`}
                    tone="secondary"
                    disabled={atLimit || saving}
                    onPress={() => {
                      setError(null);
                      setEditor({ title: "", prompt: "" });
                    }}
                  />
                ) : null}
              </View>

              {canEdit && hasDraftToSave && !atLimit ? (
                <Button
                  label={gt`Save Current Draft as Prompt`}
                  tone="secondary"
                  fullWidth
                  disabled={saving}
                  onPress={() => {
                    setError(null);
                    setEditor({ title: "", prompt: props.readDraft().trim() });
                  }}
                />
              ) : null}

              {undoDelete ? (
                <View className="flex-row items-center justify-between gap-2 rounded-xl border border-border bg-subtle px-3 py-2">
                  <Text
                    className="min-w-0 flex-1 font-sans text-xs text-foreground"
                    numberOfLines={1}
                  >
                    {gt`Removed "${{ title: undoDelete.item.title }}"`}
                  </Text>
                  <Button
                    label={gt`Undo`}
                    tone="secondary"
                    disabled={saving}
                    onPress={() => void handleUndoDelete()}
                  />
                </View>
              ) : null}

              {error ? (
                <Text
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite"
                  className="font-sans text-sm text-danger-foreground"
                >
                  {error}
                </Text>
              ) : null}

              {savedPrompts.length === 0 ? (
                <View className="items-center gap-2 py-8">
                  <Text className="font-sans text-sm text-foreground-muted">
                    {gt`No saved prompts yet`}
                  </Text>
                </View>
              ) : filtered.length === 0 ? (
                <View className="items-center gap-2 py-8">
                  <Text className="font-sans text-sm text-foreground-muted">
                    {gt`No prompts match your search`}
                  </Text>
                  <Button label={gt`Clear Search`} tone="secondary" onPress={() => setQuery("")} />
                </View>
              ) : (
                <View className="gap-2">
                  {filtered.map((item) => {
                    const originalIndex = savedPrompts.findIndex((entry) => entry.id === item.id);
                    return (
                      <View
                        key={item.id}
                        className="flex-row items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5"
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={item.title}
                          onPress={() => handleSelect(item)}
                          className="min-w-0 flex-1 gap-0.5 active:opacity-70"
                        >
                          <Text
                            className="font-t3-medium text-sm text-foreground"
                            numberOfLines={1}
                          >
                            {item.title}
                          </Text>
                          <Text
                            className="font-sans text-xs text-foreground-muted"
                            numberOfLines={1}
                          >
                            {savedPromptPreview(item.prompt, 90)}
                          </Text>
                        </Pressable>
                        {canEdit ? (
                          <View className="flex-row items-center gap-1">
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={gt`Edit "${{ title: item.title }}"`}
                              disabled={saving}
                              onPress={() => {
                                setError(null);
                                setEditor({
                                  id: item.id,
                                  title: item.title,
                                  prompt: item.prompt,
                                });
                              }}
                              className="size-[44px] items-center justify-center rounded-lg active:bg-subtle"
                            >
                              <SymbolView
                                name="pencil"
                                size={16}
                                tintColorClassName="accent-icon-muted"
                                type="monochrome"
                              />
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={gt`Delete "${{ title: item.title }}"`}
                              disabled={saving}
                              onPress={() =>
                                void handleDelete(item, originalIndex >= 0 ? originalIndex : 0)
                              }
                              className="size-[44px] items-center justify-center rounded-lg active:bg-subtle"
                            >
                              <SymbolView
                                name="trash"
                                size={16}
                                tintColorClassName="accent-icon-muted"
                                type="monochrome"
                              />
                            </Pressable>
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </SheetFormScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
