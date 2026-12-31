import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { KeybindingShortcut } from "@t3tools/contracts/keybindings";
import { matchesKeybindingShortcut } from "@t3tools/shared/keybindings";
import { useParams, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { getAppModalReturnThreadTarget } from "../components/sidebar/mainAppLocation";
import { useComposerDraftStore } from "../composerDraftStore";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { formatShortcutLabel } from "../keybindings";
import { withoutAssistantCitationHash } from "../lib/assistantCitationNavigation";
import {
  blockConfirmationShortcut,
  hasCommandForKeyDown,
  registerCommands,
} from "../shortcuts/dispatcher";
import { readThreadShell } from "../state/entities";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { canvasesOf, canvasForThread, nextCanvasName, projectGroupOf } from "./canvas.logic";
import { followDrafts, releaseDraft } from "./canvasDrafts";
import { closeProjectSessions } from "./canvasOpen";
import {
  centerOnOpen,
  createCanvas,
  deleteCanvas,
  latestCanvas,
  sortThreadNodes,
  useCanvasLayout,
} from "./canvasStore";
import { useCanvasThread } from "./useCanvasThread";

type AppRouter = ReturnType<typeof useRouter>;
type ProjectGroups = ReturnType<typeof useSidebarProjectGroups>;

// Not a keybinding command: the server validates those, and the bundled one has never heard of it.
const TOGGLE_SHORTCUT: KeybindingShortcut = {
  key: "c",
  modKey: true,
  altKey: true,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};

export const canvasShortcutLabel = () => formatShortcutLabel(TOGGLE_SHORTCUT);

export const isCanvasPage = (pathname: string) => /^\/canvas(\/|$)/.test(pathname);

/** The canvas on screen, for marking it in the sidebar. */
export const useOpenCanvasId = (): string | null =>
  useParams({ strict: false, select: (params) => params.canvasId ?? null });

const goToCanvas = (router: AppRouter, canvasId: string) =>
  router.navigate({ to: "/canvas/$canvasId", params: { canvasId } });

const goToLastThread = (router: AppRouter) =>
  router.navigate({ href: useCanvasLayout.getState().lastThreadHref ?? "/" });

/** Opens, adds and deletes canvases from outside them. */
export function useCanvasActions() {
  const gt = useGT();
  const router = useRouter();
  const openId = useOpenCanvasId();
  return {
    open: (canvasId: string) => {
      if (canvasId !== openId) void goToCanvas(router, canvasId);
    },
    add: (group: ProjectGroups[number]) => {
      const taken = canvasesOf(useCanvasLayout.getState().canvases, group).map(({ name }) => name);
      const canvas = createCanvas(
        scopeProjectRef(group.environmentId, group.id),
        nextCanvasName(gt`Canvas`, taken),
      );
      void goToCanvas(router, canvas.id);
    },
    remove: async (canvasId: string) => {
      // First, as the page of a canvas that is gone goes to another one.
      if (canvasId === openId) await goToLastThread(router);
      const canvas = useCanvasLayout.getState().canvases.find(({ id }) => id === canvasId);
      deleteCanvas(canvasId);
      if (!canvas) return;
      canvas.nodes.forEach(releaseDraft);
      closeProjectSessions(canvas.nodes);
    },
  };
}

/** The thread or draft on screen, also under Settings or Usage, and its project. */
function currentThread(): {
  readonly threadRef: ScopedThreadRef | null;
  readonly isDraft: boolean;
  readonly projectRef: ScopedProjectRef | null;
} {
  const target = getAppModalReturnThreadTarget();
  if (target?.kind === "server") {
    const shell = readThreadShell(target.threadRef);
    return {
      threadRef: target.threadRef,
      isDraft: false,
      projectRef: shell && scopeProjectRef(shell.environmentId, shell.projectId),
    };
  }
  const draft = target ? useComposerDraftStore.getState().getDraftSession(target.draftId) : null;
  return draft
    ? {
        threadRef: { environmentId: draft.environmentId, threadId: draft.threadId },
        isDraft: true,
        projectRef: scopeProjectRef(draft.environmentId, draft.projectId),
      }
    : { threadRef: null, isDraft: false, projectRef: null };
}

/**
 * Goes to the canvas of the thread being left, centered on that thread, or from a canvas to the
 * last open thread. A project without a canvas gets one with the thread on it.
 */
export function useToggleCanvas(): () => void {
  const gt = useGT();
  const router = useRouter();
  const groups = useSidebarProjectGroups();
  return () => {
    if (isCanvasPage(router.state.location.pathname)) {
      void goToLastThread(router);
      return;
    }
    const { canvases } = useCanvasLayout.getState();
    const { threadRef, isDraft, projectRef } = currentThread();
    const canvas = projectRef
      ? (canvasForThread(canvases, projectGroupOf(groups, projectRef), threadRef) ??
        createCanvas(projectRef, gt`Canvas`, isDraft ? null : threadRef))
      : latestCanvas(canvases);
    centerOnOpen(threadRef);
    if (canvas) void goToCanvas(router, canvas.id);
    else void router.navigate({ to: "/canvas" });
  };
}

function trackLastThread(router: AppRouter): () => void {
  const record = () => {
    if (!resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {})) return;
    const lastThreadHref = withoutAssistantCitationHash(router.state.location.href);
    if (useCanvasLayout.getState().lastThreadHref !== lastThreadHref) {
      useCanvasLayout.setState({ lastThreadHref });
    }
  };
  record();
  return router.subscribe("onResolved", record);
}

/** Moves one thread's nodes from before canvases had projects to its project's canvas. */
function UnsortedThread({
  threadRef,
  groups,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly groups: ProjectGroups;
}) {
  const gt = useGT();
  const { project } = useCanvasThread(threadRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the saved canvas can only be sorted once the server has said which project the thread is in
  useEffect(() => {
    if (!project) return;
    const projectRef = scopeProjectRef(project.environmentId, project.id);
    sortThreadNodes(threadRef, projectRef, projectGroupOf(groups, projectRef), gt`Canvas`);
  }, [groups, gt, project, threadRef]);
  return null;
}

function UnsortedThreads() {
  const unsorted = useCanvasLayout((state) => state.unsorted);
  const groups = useSidebarProjectGroups();
  const threads = new Map(unsorted.map(({ threadRef }) => [scopedThreadKey(threadRef), threadRef]));
  return [...threads].map(([key, threadRef]) => (
    <UnsortedThread key={key} threadRef={threadRef} groups={groups} />
  ));
}

/** The shortcut for `useToggleCanvas`, and what has to run whether or not a canvas is open. */
function CanvasShortcut() {
  const router = useRouter();
  const toggle = useEffectEvent(useToggleCanvas());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Holds the subscriptions and the key handler while the app is mounted.
  useEffect(() => {
    const stopTracking = trackLastThread(router);
    const stopFollowing = followDrafts();
    const unregister = registerCommands(
      {},
      {
        // Ahead of the terminal, which would send the key to the shell.
        capture: true,
        onKeyDown: (event) => {
          if (!matchesKeybindingShortcut(event, TOGGLE_SHORTCUT, navigator.platform)) return false;
          // A command the user bound to the same key wins.
          if (hasCommandForKeyDown(event)) return false;
          if (blockConfirmationShortcut(event)) return true;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) toggle();
          return true;
        },
      },
    );
    return () => {
      stopTracking();
      stopFollowing();
      unregister();
    };
  }, [router]);
  return null;
}

/** What canvases need while the app is open, on one or not. */
export function CanvasHost() {
  const hasUnsorted = useCanvasLayout((state) => state.unsorted.length > 0);
  return (
    <>
      <CanvasShortcut />
      {hasUnsorted ? <UnsortedThreads /> : null}
    </>
  );
}
