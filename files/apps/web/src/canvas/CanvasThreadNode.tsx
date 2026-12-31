import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { AuthPreviewOperateScope, AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { T, useGT, useMessages } from "gt-react";
import { FolderTreeIcon, GlobeIcon, Maximize2Icon, SquareTerminalIcon } from "lucide-react";

import { usePreviewAvailable } from "../browser/previewRuntime";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { RelativeTime } from "../components/RelativeTime";
import {
  resolveThreadLastVisitedAt,
  resolveThreadStatusPill,
  type ThreadStatusPill,
} from "../components/Sidebar.logic";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { cn } from "../lib/utils";
import { useEnvironmentScope } from "../state/session";
import { useUiStateStore } from "../uiStateStore";
import type { CanvasThreadNode as ThreadNode } from "./canvas.logic";
import { releaseDraft } from "./canvasDrafts";
import { CanvasNodeFrame, NodeAction } from "./CanvasNodeFrame";
import { openBrowser, openFiles, openTerminal } from "./canvasOpen";
import { removeNode } from "./canvasStore";
import { CanvasThreadChat, useOpenThread } from "./CanvasThreadChat";
import { useCanvasThread } from "./useCanvasThread";

function StatusDot({ status }: { readonly status: ThreadStatusPill | null }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full",
        status?.dotClass ?? "bg-muted-foreground/30",
        status?.pulse && "motion-safe:animate-status-pulse",
      )}
    />
  );
}

export function CanvasThreadNode({ node }: { readonly node: ThreadNode }) {
  const gt = useGT();
  const m = useMessages();
  const { threadRef } = node;
  const { shell, draft, project, title } = useCanvasThread(threadRef);
  // It outlives `draft`: the chat stays on it until the server has taken over the first message.
  const draftId = useComposerDraftStore((state) => {
    const id = DraftId.make(node.id);
    return state.getDraftSession(id) === null ? null : id;
  });
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(threadRef)],
  );
  const status =
    shell === null
      ? null
      : resolveThreadStatusPill({
          thread: {
            ...shell,
            lastVisitedAt: resolveThreadLastVisitedAt(shell.lastVisitedAt, localLastVisitedAt),
          },
        });
  const canUseTerminal = useEnvironmentScope(threadRef.environmentId, AuthTerminalOperateScope);
  const canOperateBrowser = useEnvironmentScope(threadRef.environmentId, AuthPreviewOperateScope);
  const canUseBrowser = usePreviewAvailable(threadRef.environmentId) && canOperateBrowser;
  const openThread = useOpenThread();
  const statusLabel = status ? (
    <span className={cn("shrink-0 text-xs", status.colorClass)}>{m(status.label)}</span>
  ) : null;

  return (
    <CanvasNodeFrame
      node={node}
      title={title}
      available={shell !== null || draft !== null}
      leading={<StatusDot status={status} />}
      trailing={statusLabel}
      actions={
        <>
          {shell && project && canUseTerminal ? (
            <NodeAction label={gt`Open terminal`} onClick={() => openTerminal(threadRef)}>
              <SquareTerminalIcon />
            </NodeAction>
          ) : null}
          {shell && project ? (
            <NodeAction label={gt`Open files`} onClick={() => openFiles(threadRef, null)}>
              <FolderTreeIcon />
            </NodeAction>
          ) : null}
          {shell && canUseBrowser ? (
            <NodeAction label={gt`Open browser`} onClick={() => void openBrowser(threadRef)}>
              <GlobeIcon />
            </NodeAction>
          ) : null}
          <NodeAction label={gt`Open full thread`} onClick={() => openThread(threadRef)}>
            <Maximize2Icon />
          </NodeAction>
        </>
      }
      closeLabel={gt`Remove from canvas`}
      onClose={() => {
        removeNode(node.id);
        releaseDraft(node);
      }}
      card={{
        overline: (
          <>
            {project ? <ProjectFavicon project={project} /> : null}
            <span className="truncate">{project?.title}</span>
          </>
        ),
        badge: status ? <StatusDot status={status} /> : null,
        badgeLabel: statusLabel,
        details: shell ? (
          <>
            <span className="shrink-0">
              <RelativeTime timestamp={shell.updatedAt} />
            </span>
            {shell.branch ? (
              <>
                <span aria-hidden>·</span>
                <span className="truncate">{shell.branch}</span>
              </>
            ) : null}
          </>
        ) : draft ? (
          <T>Not sent yet</T>
        ) : null,
      }}
    >
      {({ hidden, active }) => (
        <CanvasThreadChat threadRef={threadRef} draftId={draftId} hidden={hidden} active={active} />
      )}
    </CanvasNodeFrame>
  );
}
