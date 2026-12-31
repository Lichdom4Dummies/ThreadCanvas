import { useAtomValue } from "@effect/atom-react";
import { deriveWorkspaceMutationId } from "@t3tools/client-runtime/state/threads";
import { useGT } from "gt-react";
import { FolderTreeIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { PierreEntryIcon } from "../components/chat/PierreEntryIcon";
import { FileSurfaceLoading } from "../components/files/fileSurfaceChrome";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { useStableCallback } from "../hooks/useStableCallback";
import { useTheme } from "../hooks/useTheme";
import { useQuietThreadVisibleTurnItems, useThreadCheckpointSummaries } from "../state/entities";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../state/server";
import { type CanvasFilesNode as FilesNode, owningProject } from "./canvas.logic";
import { CanvasNodeFrame } from "./CanvasNodeFrame";
import { removeNode, showFile } from "./canvasStore";
import { useCanvasThread, useNodeChat, useProjectFolderRevision } from "./useCanvasThread";

const FilePreviewPanel = lazy(() => import("../components/files/FilePreviewPanel"));

/** The file panel, reloading its file when an agent may have changed it. */
function CanvasFiles({
  node,
  active,
  pendingPath,
  onPendingChange,
}: {
  readonly node: FilesNode;
  readonly active: boolean;
  readonly pendingPath: string | null;
  readonly onPendingChange: (relativePath: string, pending: boolean) => void;
}) {
  const { threadRef, relativePath, folderTrail, reveal } = node;
  const { environmentId } = threadRef;
  const owner = owningProject(threadRef);
  const agentRef = owner === null ? threadRef : null;
  const chatRef = useNodeChat(threadRef);
  const { project, cwd } = useCanvasThread(threadRef);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const availableEditors = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.availableEditors,
  );
  const threadMutationId = deriveWorkspaceMutationId(
    useQuietThreadVisibleTurnItems(agentRef),
    useThreadCheckpointSummaries(agentRef).at(-1)?.completedAt ?? null,
  );
  const workspaceMutationId = useProjectFolderRevision(threadRef) ?? threadMutationId;
  if (!project || !cwd) return null;
  return (
    <Suspense fallback={<FileSurfaceLoading />}>
      <FilePreviewPanel
        key={cwd}
        environmentId={environmentId}
        cwd={cwd}
        projectName={project.title}
        projectId={project.id}
        relativePath={relativePath}
        threadRef={threadRef}
        composerDraftTarget={chatRef}
        threadless={owner !== null}
        keybindings={keybindings}
        availableEditors={availableEditors ?? []}
        openInShortcutEnabled={active}
        revealLine={reveal?.line ?? null}
        revealRequestId={reveal?.requestId ?? 0}
        onOpenFile={(path) => showFile(node.id, { relativePath: path === "." ? null : path })}
        onNavigateFolder={(path, trail) =>
          showFile(node.id, {
            relativePath: path || null,
            ...(trail === path ? {} : { folderTrail: trail }),
          })
        }
        folderTrail={folderTrail}
        onPendingChange={onPendingChange}
        selectedFilePending={pendingPath !== null && pendingPath === relativePath}
        workspaceMutationId={workspaceMutationId}
      />
    </Suspense>
  );
}

export function CanvasFilesNode({ node }: { readonly node: FilesNode }) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const { relativePath } = node;
  const { project, title: ownerTitle, ownerLabel } = useCanvasThread(node.threadRef);
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const onPendingChange = useStableCallback((path: string, pending: boolean) =>
    setPendingPath((current) => (pending ? path : current === path ? null : current)),
  );
  const unsaved = pendingPath !== null && pendingPath === relativePath;
  const title = relativePath?.split(/[\\/]/).at(-1) || gt`Files`;
  const icon =
    relativePath === null ? (
      <FolderTreeIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    ) : (
      <PierreEntryIcon pathValue={relativePath} kind="file" theme={resolvedTheme} />
    );

  return (
    <CanvasNodeFrame
      node={node}
      title={title}
      available={project !== null}
      leading={icon}
      trailing={
        <span className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">
          {unsaved ? gt`Saving…` : ownerLabel}
        </span>
      }
      closeLabel={gt`Remove from canvas`}
      onClose={() => removeNode(node.id)}
      card={{
        overline: (
          <>
            {project ? <ProjectFavicon project={project} /> : null}
            <span className="truncate">{ownerTitle}</span>
          </>
        ),
        badge: icon,
        details: <span className="truncate font-mono">{relativePath}</span>,
      }}
    >
      {({ active, hidden }) => (
        <CanvasFiles
          node={node}
          active={active && !hidden}
          pendingPath={pendingPath}
          onPendingChange={onPendingChange}
        />
      )}
    </CanvasNodeFrame>
  );
}
