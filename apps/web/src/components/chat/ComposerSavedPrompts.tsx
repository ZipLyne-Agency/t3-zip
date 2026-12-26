// T3 Zip: reusable saved prompts picker and editor for the composer.
import {
  filterSavedPrompts,
  insertSavedPromptIntoDraft,
  removeSavedPrompt,
  restoreSavedPrompt,
  savedPromptPreview,
  upsertSavedPrompt,
} from "@t3tools/client-runtime/saved-prompts";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_SAVED_PROMPTS,
  MAX_SAVED_PROMPTS,
  type SavedPromptSetting,
} from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";
import { BookTextIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon, XIcon } from "lucide-react";
import { memo, useId, useState, type FormEvent } from "react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { useComposerMenuProps } from "./composerEventScope";

export type SavedPromptEditorState =
  | { readonly mode: "create"; readonly draftText?: string | undefined }
  | { readonly mode: "edit"; readonly prompt: SavedPromptSetting };

export function SavedPromptEditorDialog(props: {
  readonly open: boolean;
  readonly initialPrompt: SavedPromptSetting | null;
  readonly initialDraftText?: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (input: {
    readonly id?: string | undefined;
    readonly title: string;
    readonly prompt: string;
  }) => void;
}) {
  const gt = useGT();
  const formId = useId();
  const titleId = useId();
  const promptId = useId();
  const [title, setTitle] = useState(props.initialPrompt?.title ?? "");
  const [prompt, setPrompt] = useState(props.initialPrompt?.prompt ?? props.initialDraftText ?? "");
  const canSave = title.trim().length > 0 && prompt.trim().length > 0;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!canSave) return;
    props.onSave({
      ...(props.initialPrompt ? { id: props.initialPrompt.id } : {}),
      title: title.trim(),
      prompt: prompt.trim(),
    });
    props.onOpenChange(false);
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {props.initialPrompt ? <T>Edit Saved Prompt</T> : <T>New Saved Prompt</T>}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form id={formId} onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={titleId}>
                <T>Title</T>
              </Label>
              <Input
                id={titleId}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={gt`Slop Audit`}
                autoFocus
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={promptId}>
                <T>Prompt</T>
              </Label>
              <Textarea
                id={promptId}
                rows={5}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder={gt`Write the prompt you want to reuse`}
                required
              />
            </div>
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId} disabled={!canSave}>
            <T>Save Prompt</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Mounted outside the composer <form> so portal submit events never submit the chat composer. */
export function ComposerSavedPromptEditorHost(props: {
  readonly environmentId: EnvironmentId;
  readonly editorState: SavedPromptEditorState | null;
  readonly onClose: () => void;
}) {
  const savedPrompts = useEnvironmentSettings(
    props.environmentId,
    (settings) => settings.savedPrompts ?? DEFAULT_SAVED_PROMPTS,
  );
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);

  if (!props.editorState) return null;

  return (
    <SavedPromptEditorDialog
      key={props.editorState.mode === "edit" ? props.editorState.prompt.id : "new"}
      open
      initialPrompt={props.editorState.mode === "edit" ? props.editorState.prompt : null}
      initialDraftText={
        props.editorState.mode === "create" ? props.editorState.draftText : undefined
      }
      onOpenChange={(nextOpen) => {
        if (!nextOpen) props.onClose();
      }}
      onSave={(input) => {
        const next = upsertSavedPrompt(savedPrompts, input);
        void updateSettings({ savedPrompts: [...next] });
      }}
    />
  );
}

export const ComposerSavedPromptsButton = memo(function ComposerSavedPromptsButton(props: {
  readonly environmentId: EnvironmentId;
  readonly hasDraft: boolean;
  readonly readDraft: () => string;
  readonly disabled?: boolean | undefined;
  readonly onInsertPrompt: (nextDraft: string) => void;
  readonly onOpenEditor: (state: SavedPromptEditorState) => void;
}) {
  const gt = useGT();
  const composerFloatingLayerProps = useComposerMenuProps();
  const savedPrompts = useEnvironmentSettings(
    props.environmentId,
    (settings) => settings.savedPrompts ?? DEFAULT_SAVED_PROMPTS,
  );
  const readLatestPrompts = useStableCallback(() => savedPrompts);

  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const canEdit = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const filtered = filterSavedPrompts(savedPrompts, query);
  const atLimit = savedPrompts.length >= MAX_SAVED_PROMPTS;

  const handleSelectPrompt = (item: SavedPromptSetting) => {
    const nextDraft = insertSavedPromptIntoDraft(props.readDraft(), item.prompt);
    props.onInsertPrompt(nextDraft);
    setOpen(false);
    setQuery("");
  };

  const handleDeletePrompt = (item: SavedPromptSetting, index: number) => {
    const next = removeSavedPrompt(readLatestPrompts(), item.id);
    void updateSettings({ savedPrompts: [...next] });
    toastManager.add({
      type: "info",
      title: gt`Removed "${{ title: item.title }}"`,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          const restored = restoreSavedPrompt(readLatestPrompts(), item, index);
          void updateSettings({ savedPrompts: [...restored] });
        },
      },
    });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setQuery("");
      }}
    >
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={props.disabled}
                onPointerDown={(event) => event.preventDefault()}
                aria-label={gt`Saved Prompts`}
              />
            }
          />
        }
        label={<T>Saved Prompts</T>}
      >
        <BookTextIcon />
      </SharedTooltipTrigger>

      <PopoverPopup
        side="top"
        align="start"
        width="lg"
        padding="none"
        {...composerFloatingLayerProps}
      >
        <div className="flex flex-col overflow-hidden">
          <div className="flex items-center gap-1.5 border-b border-border/70 px-2.5 py-2">
            <div className="relative flex min-w-0 flex-1 items-center">
              <SearchIcon className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={gt`Search prompts…`}
                aria-label={gt`Search saved prompts`}
                autoFocus
                className="h-7 w-full rounded-md bg-transparent pl-7 pr-7 text-sm text-foreground placeholder:text-muted-foreground outline-none"
              />
              {query ? (
                <button
                  type="button"
                  aria-label={gt`Clear search`}
                  onClick={() => setQuery("")}
                  className="absolute right-0.5 inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <XIcon className="size-3.5" />
                </button>
              ) : null}
            </div>
            {canEdit ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={atLimit}
                className="shrink-0 whitespace-nowrap"
                onClick={() => {
                  setOpen(false);
                  props.onOpenEditor({ mode: "create" });
                }}
              >
                <PlusIcon className="size-3.5" />
                <T>New</T>
              </Button>
            ) : null}
          </div>

          {canEdit && props.hasDraft && !atLimit ? (
            <div className="border-b border-border/60 px-2 py-1.5">
              <button
                type="button"
                onClick={() => {
                  const draftText = props.readDraft().trim();
                  setOpen(false);
                  props.onOpenEditor({ mode: "create", draftText });
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset outline-none"
              >
                <PlusIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">
                  <T>Save Current Draft as Prompt</T>
                </span>
              </button>
            </div>
          ) : null}

          <div className="max-h-72 overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {savedPrompts.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
                <p className="text-xs text-muted-foreground">
                  <T>No saved prompts yet</T>
                </p>
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
                <p className="text-xs text-muted-foreground">
                  <T>No prompts match your search</T>
                </p>
                <Button type="button" variant="ghost" size="xs" onClick={() => setQuery("")}>
                  <T>Clear Search</T>
                </Button>
              </div>
            ) : (
              <div className="space-y-0.5" role="list" aria-label={gt`Saved Prompts`}>
                {filtered.map((item) => {
                  const originalIndex = savedPrompts.findIndex((entry) => entry.id === item.id);
                  return (
                    <div
                      key={item.id}
                      role="listitem"
                      className="group relative flex items-center gap-1 rounded-md transition-colors hover:bg-accent/70 focus-within:bg-accent/70"
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectPrompt(item)}
                        className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      >
                        <span className="truncate text-sm font-medium text-foreground">
                          {item.title}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {savedPromptPreview(item.prompt)}
                        </span>
                      </button>
                      {canEdit ? (
                        <div className="flex shrink-0 items-center gap-1 pe-1.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={gt`Edit "${{ title: item.title }}"`}
                            onClick={(event) => {
                              event.stopPropagation();
                              setOpen(false);
                              props.onOpenEditor({ mode: "edit", prompt: item });
                            }}
                          >
                            <PencilIcon className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={gt`Delete "${{ title: item.title }}"`}
                            onClick={(event) => {
                              event.stopPropagation();
                              handleDeletePrompt(item, originalIndex >= 0 ? originalIndex : 0);
                            }}
                          >
                            <Trash2Icon className="size-3.5" />
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
});
