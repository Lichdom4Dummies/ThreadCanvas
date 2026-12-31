import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { projectScriptCwd } from "@t3tools/shared/projectScripts";
import { useGT } from "gt-react";

import { useOpenThreadFamily } from "../components/ThreadRouteView";
import { useComposerDraftStore } from "../composerDraftStore";
import { useProject, useQuietThreadShell } from "../state/entities";
import { useEnvironmentShellHasSnapshot } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import { frontThread, owningProject } from "./canvas.logic";
import { useCanvas, useCanvasView } from "./canvasStore";

const useOpenCanvas = () => useCanvas(useCanvasView((state) => state.canvasId));

/** The thread or project a node belongs to, and the checkout its terminals and files are in. */
export function useCanvasThread(threadRef: ScopedThreadRef) {
  const gt = useGT();
  const owner = owningProject(threadRef);
  const canvasProject = useOpenCanvas()?.projectRef;
  const shell = useQuietThreadShell(threadRef);
  const snapshotLoaded = useEnvironmentShellHasSnapshot(threadRef.environmentId);
  // A thread not sent yet, which only this app knows of.
  const draft = useComposerDraftStore((state) =>
    shell === null ? state.getDraftSessionByRef(threadRef) : null,
  );
  // Older settled threads are left out of the list until something asks for them.
  useOpenThreadFamily(
    threadRef,
    snapshotLoaded && shell === null && draft === null && owner === null,
  );
  const thread = shell ?? draft;
  const project = useProject(
    owner ?? (thread && scopeProjectRef(thread.environmentId, thread.projectId)),
  );
  const worktreePath = thread?.worktreePath ?? null;
  const title =
    owner !== null && project !== null
      ? project.title
      : shell !== null
        ? shell.title || gt`Untitled thread`
        : draft !== null
          ? gt`New thread`
          : !snapshotLoaded
            ? gt`Loading…`
            : owner !== null
              ? gt`Project not found`
              : gt`Thread not found`;
  const isCanvasProjects =
    owner !== null &&
    owner.environmentId === canvasProject?.environmentId &&
    owner.projectId === canvasProject.projectId;
  return {
    shell,
    draft,
    project,
    worktreePath,
    cwd: project
      ? projectScriptCwd({ project: { cwd: project.workspaceRoot }, worktreePath })
      : null,
    title,
    /** Says whose a node is where that is not plain: null for the canvas's own project. */
    ownerLabel: isCanvasProjects ? null : title,
  };
}

/**
 * The chat that what is picked in a node goes to: its thread's, or for a project's node the one
 * last used on the canvas. With none there, `useChatForProjectNodes` starts one.
 */
export function useNodeChat(threadRef: ScopedThreadRef): ScopedThreadRef {
  const nodes = useOpenCanvas()?.nodes;
  return (owningProject(threadRef) && nodes && frontThread(nodes)) || threadRef;
}

/**
 * Changes when an agent finishes working in a project's own folder, which is when files shown for
 * the project itself may be out of date. Null for a thread's node, whose thread says so sooner.
 */
export function useProjectFolderRevision(threadRef: ScopedThreadRef): string | null {
  const owner = owningProject(threadRef);
  return useAtomValue(environmentThreadShells.quietThreadShellsAtom, (threads) =>
    owner === null
      ? null
      : threads.reduce<string | null>((latest, thread) => {
          const completedAt = thread.latestRun?.completedAt ?? null;
          return thread.projectId === owner.projectId &&
            thread.environmentId === owner.environmentId &&
            thread.worktreePath === null &&
            completedAt !== null &&
            (latest === null || completedAt > latest)
            ? completedAt
            : latest;
        }, null),
  );
}
