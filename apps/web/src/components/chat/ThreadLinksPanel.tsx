import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadWebLink } from "@t3tools/contracts/orchestrationV2";
import { msg, useGT, useMessages } from "gt-react";
import { ExternalLinkIcon, LinkIcon } from "lucide-react";
import { memo, type MouseEvent, useState } from "react";

import { canOpenLinksInApp } from "../../browser/browserLinkTarget";
import { useOpenLink } from "../../browser/useOpenLink";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { readLocalApi } from "../../localApi";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { TooltipProvider } from "../ui/tooltip";
import { showExternalLinkContextMenu } from "./externalLinkContextMenu";
import { LinkFavicon } from "./MarkdownExternalLink";
import { MessageCopyButton } from "./MessageCopyButton";
import { ThreadDetailsControl, ThreadDetailsMoreButton } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

const COLLAPSED_LINK_COUNT = 4;

interface ThreadLinksPanelProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

/** Web pages the thread's agent linked to, latest first. Hidden while there are none. */
export const ThreadLinksPanel = memo(function ThreadLinksPanel(props: ThreadLinksPanelProps) {
  // An older server doesn't know the request.
  const supported = useAtomValue(
    environmentPresentations.presentationAtom(props.environmentId),
    (presentation) => presentation?.serverConfig?.environment.capabilities.threadWebLinks === true,
  );
  if (!supported) return null;
  return <ThreadLinks key={`${props.environmentId}:${props.threadId}`} {...props} />;
});

function ThreadLinks({ environmentId, threadId }: ThreadLinksPanelProps) {
  const gt = useGT();
  const m = useMessages();
  const threadRef = scopeThreadRef(environmentId, threadId);
  const openLink = useOpenLink(threadRef);
  const links = useEnvironmentQuery(
    orchestrationEnvironment.threadWebLinks({ environmentId, input: { threadId } }),
  ).data;
  const reportFailure = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };
  const open = (url: string, options: Parameters<typeof openLink>[1]) =>
    openLink(url, options).catch((error: unknown) =>
      reportFailure(gt`Unable to open in browser`, error),
    );
  const showMenu = (url: string, event: MouseEvent<HTMLElement>) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const source = contextMenuSourceOf(event);
    void showExternalLinkContextMenu({
      href: url,
      canOpenInPreview: canOpenLinksInApp(threadRef),
      position: { x: event.clientX, y: event.clientY },
      showContextMenu: (items, position) => api.contextMenu.show(items, position, source),
      openInPreview: (target) => open(target, { target: "app" }),
      openExternal: (target) => open(target, { target: "system" }),
      copyLink: (target) =>
        writeTextToClipboard(target, {
          target: "link",
          unavailableMessage: msg("Clipboard API is unavailable while copying link."),
          failureMessage: msg("Failed to copy link to the clipboard."),
        }),
      reportFailure: (operation, error) =>
        operation === "copy-link"
          ? reportFailure(gt`Failed to copy link to the clipboard.`, error)
          : console.error(error),
    });
  };
  return (
    <ThreadLinksList
      links={links ?? []}
      onOpen={(url, event) => void open(url, { event })}
      onOpenExternal={(url) => void open(url, { target: "system" })}
      onContextMenu={showMenu}
    />
  );
}

export function ThreadLinksList({
  links,
  onOpen,
  onOpenExternal,
  onContextMenu,
}: {
  readonly links: ReadonlyArray<OrchestrationV2ThreadWebLink>;
  readonly onOpen: (url: string, event: MouseEvent<HTMLElement>) => void;
  readonly onOpenExternal: (url: string) => void;
  readonly onContextMenu: (url: string, event: MouseEvent<HTMLElement>) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  if (links.length === 0) return null;

  return (
    <ThreadDetailsSection
      headingId="thread-details-links-heading"
      title={gt({ context: "thread details section: web pages the agent linked to" })`Links`}
    >
      {/* Adjacent rows share the hover delay, so the next row's tooltip opens at once. */}
      <TooltipProvider>
        <ul data-thread-details-link-list className="m-0 list-none p-0">
          {(expanded ? links : links.slice(0, COLLAPSED_LINK_COUNT)).map((link) => (
            <li key={link.url} className="group relative">
              <SharedTooltipTrigger
                render={
                  <ThreadDetailsControl
                    size="sm"
                    variant="ghost"
                    part="row"
                    multiline
                    render={
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(event) => {
                          event.preventDefault();
                          onOpen(link.url, event);
                        }}
                        onKeyDown={openContextMenuFromKeyboard}
                        onContextMenu={(event) => onContextMenu(link.url, event)}
                      />
                    }
                  />
                }
                label={
                  <div className="flex max-w-72 flex-col gap-1 text-pretty">
                    {link.description === null ? null : <p>{link.description}</p>}
                    <p className="break-all text-muted-foreground">{link.url}</p>
                  </div>
                }
                side="left"
              >
                <LinkFavicon
                  host={new URL(link.url).host}
                  className="flex size-4 shrink-0 items-center justify-center text-muted-foreground"
                />
                {/* The end padding keeps text clear of the row's buttons while they show. */}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 group-focus-within:pe-13 group-hover:pe-13 pointer-coarse:pe-13">
                  <span
                    dir="auto"
                    className="truncate text-sm font-medium leading-4 text-foreground/85"
                  >
                    {link.title}
                  </span>
                  {link.description === null ? null : (
                    <span
                      dir="auto"
                      className="truncate text-2xs font-normal leading-4 text-muted-foreground"
                    >
                      {link.description}
                    </span>
                  )}
                </span>
              </SharedTooltipTrigger>
              <div className="pointer-events-none absolute end-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100">
                <MessageCopyButton
                  text={link.url}
                  label={gt`Copy link`}
                  icon={LinkIcon}
                  size="icon-xs"
                  variant="ghost"
                />
                <SharedTooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Open in system browser`}
                      onClick={() => onOpenExternal(link.url)}
                    />
                  }
                  label={gt`Open in system browser`}
                >
                  <ExternalLinkIcon className="size-3" />
                </SharedTooltipTrigger>
              </div>
            </li>
          ))}
        </ul>
      </TooltipProvider>
      {links.length > COLLAPSED_LINK_COUNT ? (
        <ThreadDetailsMoreButton
          expanded={expanded}
          remaining={links.length - COLLAPSED_LINK_COUNT}
          onToggle={() => setExpanded(!expanded)}
        />
      ) : null}
    </ThreadDetailsSection>
  );
}
