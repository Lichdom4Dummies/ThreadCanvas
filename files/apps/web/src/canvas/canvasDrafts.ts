import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

import { hasPendingKeys } from "../components/chat/pendingKeys";
import {
  composerDraftHasUserContent,
  DraftId,
  type DraftSessionState,
  GROUP_DRAFT_KEY_SEPARATOR,
  useComposerDraftStore,
} from "../composerDraftStore";
import { createNewThreadHandler, type NewThreadHandler } from "../hooks/useHandleNewThread";
import {
  type CanvasNode,
  frontThread,
  isSameThread,
  owningProject,
  type Point,
} from "./canvas.logic";
import { focusNode } from "./CanvasNodeFrame";
import {
  addNode,
  followThread,
  readNodes,
  removeNodes,
  useCanvasLayout,
  useCanvasView,
} from "./canvasStore";

type DraftStore = ReturnType<typeof useComposerDraftStore.getState>;

/**
 * A thread not sent yet is a draft, and T3 keeps one ordinary draft for each project: New thread
 * opens it again while it is empty. A draft on a canvas is filed apart from that one, the way a
 * thread group's is, so each stays where it was put.
 */
const canvasDraftKey = (draft: DraftSessionState, draftId: string) =>
  `${draft.logicalProjectKey}${GROUP_DRAFT_KEY_SEPARATOR}canvas:${draftId}`;

/** Files a draft under `key` alone, or under nothing. */
function fileDraft(draftId: string, key: string | null) {
  useComposerDraftStore.setState(
    ({ logicalProjectDraftThreadKeyByLogicalProjectKey: draftIds }) => ({
      logicalProjectDraftThreadKeyByLogicalProjectKey: {
        ...Object.fromEntries(Object.entries(draftIds).filter(([, id]) => id !== draftId)),
        ...(key === null ? {} : { [key]: draftId }),
      },
    }),
  );
}

function keepApart(state: DraftStore, draftId: string) {
  const draft = state.draftThreadsByThreadKey[draftId];
  if (!draft) return;
  const key = canvasDraftKey(draft, draftId);
  const keys = Object.entries(state.logicalProjectDraftThreadKeyByLogicalProjectKey)
    .filter(([, id]) => id === draftId)
    .map(([entry]) => entry);
  if (keys.length !== 1 || keys[0] !== key) fileDraft(draftId, key);
}

/** The thread a draft is, or was sent as. */
function threadOfDraft(state: DraftStore, draftId: string): ScopedThreadRef | null {
  const draft = state.draftThreadsByThreadKey[draftId];
  if (!draft) return state.promotedDraftRedirects[draftId] ?? null;
  const { environmentId, threadId, promotedTo } = draft;
  return promotedTo ?? { environmentId, threadId };
}

/**
 * Lets go of a draft that is leaving its canvas. One with something in it stays in the sidebar,
 * where T3 lists drafts; an empty one is dropped.
 */
export function releaseDraft(node: CanvasNode) {
  if (node.kind !== "thread") return;
  const draftId = DraftId.make(node.id);
  const store = useComposerDraftStore.getState();
  const draft = store.getDraftSession(draftId);
  if (!draft || draft.promotedTo) return;
  if (
    hasPendingKeys(draftId) ||
    store.sendingDraftsByThreadKey[draftId] !== undefined ||
    composerDraftHasUserContent(store.getComposerDraft(draftId))
  ) {
    fileDraft(draftId, null);
  } else store.clearDraftThread(draftId);
}

/** Keeps every canvas right as its drafts are sent, moved to another machine or discarded. */
export function followDrafts(): () => void {
  return useComposerDraftStore.subscribe((state, previous) => {
    if (
      state.draftThreadsByThreadKey === previous.draftThreadsByThreadKey &&
      state.logicalProjectDraftThreadKeyByLogicalProjectKey ===
        previous.logicalProjectDraftThreadKeyByLogicalProjectKey
    ) {
      return;
    }
    const discarded = new Set<string>();
    for (const { nodes } of useCanvasLayout.getState().canvases) {
      for (const node of nodes) {
        if (node.kind !== "thread") continue;
        if (previous.draftThreadsByThreadKey[node.id] === undefined) continue;
        const threadRef = threadOfDraft(state, node.id);
        if (threadRef === null) discarded.add(node.id);
        else {
          if (!isSameThread(threadRef, node.threadRef)) followThread(node.threadRef, threadRef);
          keepApart(state, node.id);
        }
      }
    }
    if (discarded.size > 0) removeNodes(discarded);
  });
}

const FOCUS_WAIT_MS = 2000;

/** Puts the cursor in a node's composer once it is there, unless the user clicks elsewhere first. */
function focusComposer(nodeId: string) {
  const deadline = performance.now() + FOCUS_WAIT_MS;
  const waiting = new AbortController();
  document.addEventListener("pointerdown", () => waiting.abort(), {
    capture: true,
    signal: waiting.signal,
  });
  const attempt = () => {
    if (waiting.signal.aborted) return;
    const composer = document.querySelector<HTMLElement>(
      `[data-canvas-node="${CSS.escape(nodeId)}"] [data-workspace-area="composer"] [contenteditable="true"]`,
    );
    composer?.focus({ preventScroll: true });
    if (
      (composer !== null && document.activeElement === composer) ||
      performance.now() > deadline
    ) {
      waiting.abort();
    } else requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}

export interface NewCanvasThreadPlace {
  /** A world point. */
  readonly at?: Point | undefined;
  readonly beside?: ScopedThreadRef | undefined;
}

/**
 * Starts a thread on the canvas on screen, as T3 does elsewhere but without leaving the canvas:
 * its composer appears in a node, which is the thread's own once the first message is sent.
 */
export function useNewCanvasThread() {
  const router = useRouter();
  return ({ at, beside }: NewCanvasThreadPlace = {}): NewThreadHandler =>
    async (projectRef, options) => {
      const { canvasId } = useCanvasView.getState();
      if (canvasId === null) return null;
      const start = createNewThreadHandler({ state: router.state, navigate: async () => {} });
      const opened = await start(projectRef, options);
      const store = useComposerDraftStore.getState();
      const threadRef = opened && threadOfDraft(store, opened.draftId);
      if (!opened || !threadRef || useCanvasView.getState().canvasId !== canvasId) return null;
      const node = addNode(
        { kind: "thread", threadRef },
        {
          id: opened.draftId,
          at,
          beside: beside && readNodes().find((entry) => isSameThread(entry.threadRef, beside)),
          quiet: true,
        },
      );
      keepApart(store, opened.draftId);
      focusNode(node);
      focusComposer(node.id);
      return opened;
    };
}

/**
 * Starts a thread for what is sent to the chat from a project's own terminal, file or page while
 * the canvas has no thread to take it. `useNodeChat` picks the thread otherwise.
 */
export function useChatForProjectNodes() {
  const newCanvasThread = useNewCanvasThread();
  const startWith = useEffectEvent(async (from: ScopedThreadRef, projectRef: ScopedProjectRef) => {
    const opened = await newCanvasThread()(projectRef);
    if (opened) useComposerDraftStore.getState().moveComposerContent(from, opened.draftId);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the draft store, which shared panels write to on their own
  useEffect(() => {
    let starting = false;
    return useComposerDraftStore.subscribe((state, previous) => {
      if (starting || state.draftsByThreadKey === previous.draftsByThreadKey) return;
      const nodes = readNodes();
      if (frontThread(nodes) !== null) return;
      for (const { threadRef } of nodes) {
        const projectRef = owningProject(threadRef);
        if (!projectRef || !composerDraftHasUserContent(state.getComposerDraft(threadRef)))
          continue;
        starting = true;
        void startWith(threadRef, projectRef).finally(() => {
          starting = false;
        });
        return;
      }
    });
  }, []);
}
