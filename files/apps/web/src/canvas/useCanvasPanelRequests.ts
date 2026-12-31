import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useEffect, useEffectEvent } from "react";

import {
  previewMiniPlayerSourceThreadRef,
  usePreviewMiniPlayerStore,
} from "../previewMiniPlayerStore";
import { useRightPanelStore } from "../rightPanelStore";
import { owningProject } from "./canvas.logic";
import { openBrowser, openFiles, showTab } from "./canvasOpen";
import { readNodes } from "./canvasStore";
import { useOpenThread } from "./CanvasThreadChat";

type PanelsByThread = ReturnType<typeof useRightPanelStore.getState>["byThreadKey"];

const activeSurface = (panels: PanelsByThread, threadKey: string) => {
  const panel = panels[threadKey];
  return panel?.isOpen
    ? panel.surfaces.find((surface) => surface.id === panel.activeSurfaceId)
    : undefined;
};

/** `panels` with one thread's panel as the full thread left it. */
const withPanelFrom = (previous: PanelsByThread, panels: PanelsByThread, threadKey: string) => {
  const { [threadKey]: _opened, ...others } = panels;
  const kept = previous[threadKey];
  return kept ? { ...others, [threadKey]: kept } : others;
};

const threadsOnCanvas = () =>
  new Map(readNodes().map(({ threadRef }) => [scopedThreadKey(threadRef), threadRef]));

// Putting a panel back notifies the subscription below too, and would read as another request.
let restoringPanel = false;
// Outside the hook: React Compiler cannot optimize one that contains `finally`.
function restorePanel(byThreadKey: PanelsByThread) {
  restoringPanel = true;
  try {
    useRightPanelStore.setState({ byThreadKey });
  } finally {
    restoringPanel = false;
  }
}

/**
 * The canvas has no side panel. A file or browser tab opened there gets its own node instead;
 * anything else goes to the full thread, which shows it.
 */
export function useCanvasPanelRequests() {
  const onOpenThread = useEffectEvent(useOpenThread());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the panel store, whose panel this page does not draw
  useEffect(() => {
    return useRightPanelStore.subscribe((state, previous) => {
      if (restoringPanel || state.byThreadKey === previous.byThreadKey) return;
      for (const [threadKey, threadRef] of threadsOnCanvas()) {
        const now = activeSurface(state.byThreadKey, threadKey);
        const before = activeSurface(previous.byThreadKey, threadKey);
        if (now === undefined || now === before) continue;
        const isOpen = (id: string) =>
          state.byThreadKey[threadKey]?.surfaces.some((surface) => surface.id === id);
        // A tab closed, and the panel fell back to its neighbour; nobody asked for that one.
        if (before !== undefined && !isOpen(before.id)) continue;
        if (now.kind === "preview" && now.id !== before?.id) {
          restorePanel(withPanelFrom(previous.byThreadKey, state.byThreadKey, threadKey));
          if (now.resourceId === null) void openBrowser(threadRef);
          else showTab(threadRef, now.resourceId);
          return;
        }
        if (now.kind === "files" || (now.kind === "file" && now.attachment === undefined)) {
          const isRequest =
            now.id !== before?.id ||
            (now.kind === "file" &&
              before.kind === "file" &&
              now.revealRequestId !== before.revealRequestId);
          if (!isRequest) continue;
          restorePanel(withPanelFrom(previous.byThreadKey, state.byThreadKey, threadKey));
          if (now.kind === "file") {
            openFiles(threadRef, now.relativePath, {
              reveal: { line: now.revealLine, requestId: now.revealRequestId },
            });
          } else openFiles(threadRef, null);
          return;
        }
        if (now.id !== before?.id && owningProject(threadRef) === null) onOpenThread(threadRef);
      }
    });
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the floating browser store, whose player this page does not draw
  useEffect(
    () =>
      usePreviewMiniPlayerStore.subscribe((state, previous) => {
        for (const [threadKey, threadRef] of threadsOnCanvas()) {
          const source = state.byThreadKey[threadKey]?.source;
          if (source?.kind !== "browser" || source === previous.byThreadKey[threadKey]?.source) {
            continue;
          }
          // An agent opened it, so it appears beside its thread without moving the canvas.
          showTab(previewMiniPlayerSourceThreadRef(threadRef, source), source.tabId, {
            beside: threadRef,
            quiet: true,
          });
        }
      }),
    [],
  );
}
