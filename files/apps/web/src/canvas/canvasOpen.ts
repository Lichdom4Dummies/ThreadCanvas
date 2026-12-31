import { AuthPreviewOperateScope, AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { nextTerminalId } from "@t3tools/shared/terminalLabels";

import { isPreviewAvailableFor } from "../browser/previewRuntime";
import { closePreviewSession } from "../components/preview/closePreviewSession";
import { openPreviewSession } from "../components/preview/openPreviewSession";
import { focusTerminal } from "../lib/terminalFocus";
import { randomUUID } from "../lib/utils";
import { readThreadPreviewState } from "../previewStateStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { previewEnvironment } from "../state/preview";
import { readEnvironmentScope } from "../state/session";
import { terminalEnvironment } from "../state/terminal";
import { knownTerminalSessionsAtom } from "../state/terminalSessions";
import {
  type CanvasBrowserNode,
  type CanvasNode,
  type CanvasTerminalNode,
  isSameThread,
  isThreadNode,
  owningProject,
  type Point,
} from "./canvas.logic";
import { addNode, readNodes, revealNode, showFile, showPage } from "./canvasStore";

const threadNodeOf = (threadRef: ScopedThreadRef): CanvasNode | undefined =>
  readNodes().find((node) => isThreadNode(node, threadRef));

const terminalNodesOf = (threadRef: ScopedThreadRef): ReadonlyArray<CanvasTerminalNode> =>
  readNodes().filter(
    (node): node is CanvasTerminalNode =>
      node.kind === "terminal" && isSameThread(node.threadRef, threadRef),
  );

const knownSessions = ({ environmentId, threadId }: ScopedThreadRef) =>
  appAtomRegistry.get(knownTerminalSessionsAtom(environmentId, threadId)) ?? [];

/** Places a new terminal by its thread, or around `at`. Showing it is what starts its shell. */
export function openTerminal(threadRef: ScopedThreadRef, at?: Point): string | null {
  if (!readEnvironmentScope(threadRef.environmentId, AuthTerminalOperateScope)) return null;
  const { environmentId, threadId } = threadRef;
  // The suffix keeps a saved terminal from ever meeting a later one that reused its number.
  const terminalId = nextTerminalId(
    [
      ...knownSessions(threadRef).map((session) => session.target.terminalId),
      ...terminalNodesOf(threadRef).map((node) => node.terminalId),
    ],
    randomUUID(),
  );
  addNode(
    { kind: "terminal", threadRef: { environmentId, threadId }, terminalId },
    { at, beside: at ? undefined : threadNodeOf(threadRef) },
  );
  focusTerminal(threadRef, terminalId);
  return terminalId;
}

/** A terminal of this thread at its prompt, brought into view, or a new one. */
export function openIdleTerminal(threadRef: ScopedThreadRef): string | null {
  const idle = new Set(
    knownSessions(threadRef)
      .filter(
        ({ state }) => state.status === "running" && state.summary?.hasRunningSubprocess === false,
      )
      .map((session) => session.target.terminalId),
  );
  const node = terminalNodesOf(threadRef).find((entry) => idle.has(entry.terminalId));
  if (!node) return openTerminal(threadRef);
  revealNode(node);
  return node.terminalId;
}

/** Shows a file, or the file tree for `null`, in the node that already has it or in a new one. */
export function openFiles(
  threadRef: ScopedThreadRef,
  relativePath: string | null,
  options: {
    readonly reveal?: { readonly line: number | null; readonly requestId: number };
    readonly at?: Point | undefined;
  } = {},
) {
  const { reveal, at } = options;
  const { environmentId, threadId } = threadRef;
  const existing = readNodes().find(
    (node) =>
      node.kind === "files" &&
      isSameThread(node.threadRef, threadRef) &&
      node.relativePath === relativePath,
  );
  if (existing && relativePath !== null) {
    showFile(existing.id, { relativePath, reveal });
    revealNode(existing);
    return;
  }
  addNode(
    { kind: "files", threadRef: { environmentId, threadId }, relativePath, reveal },
    { at, beside: at ? undefined : threadNodeOf(threadRef) },
  );
}

const openTab = async (threadRef: ScopedThreadRef, url: string | null) => {
  const result = await openPreviewSession({
    threadRef,
    openPreview: (input) => runAtomCommand(appAtomRegistry, previewEnvironment.open, input),
    ...(url === null ? {} : { url }),
  });
  return result._tag === "Success" ? result.value.tabId : null;
};

/** Shows a tab of the thread's browser, in the node that already has it or in a new one. */
export function showTab(
  threadRef: ScopedThreadRef,
  tabId: string,
  options: {
    readonly at?: Point | undefined;
    /** The thread to put it next to, when that is not its own. */
    readonly beside?: ScopedThreadRef;
    readonly quiet?: boolean;
  } = {},
) {
  const { at, beside = threadRef, quiet } = options;
  const { environmentId, threadId } = threadRef;
  const existing = readNodes().find(
    (node) =>
      node.kind === "browser" && node.tabId === tabId && isSameThread(node.threadRef, threadRef),
  );
  if (existing) {
    if (!quiet) revealNode(existing);
    return;
  }
  addNode(
    { kind: "browser", threadRef: { environmentId, threadId }, tabId, url: null },
    { at, quiet, beside: at ? undefined : threadNodeOf(beside) },
  );
}

/** Opens a new tab in the thread's browser and places it. Returns whether it opened. */
export async function openBrowser(threadRef: ScopedThreadRef, at?: Point): Promise<boolean> {
  if (!readEnvironmentScope(threadRef.environmentId, AuthPreviewOperateScope)) return false;
  if (!isPreviewAvailableFor(threadRef.environmentId)) return false;
  const tabId = await openTab(threadRef, null);
  if (tabId === null) return false;
  showTab(threadRef, tabId, { at });
  return true;
}

/** Opens a browser node's page again in a new tab, after its own was closed. */
export async function reopenPage(node: CanvasBrowserNode): Promise<boolean> {
  const tabId = await openTab(node.threadRef, node.url);
  if (tabId === null) return false;
  showPage(node.id, { tabId });
  return true;
}

/**
 * Ends the terminals and browser tabs on a canvas that belong to a project itself. Nothing else
 * shows those, so they would run unseen once the canvas is gone.
 */
export function closeProjectSessions(nodes: ReadonlyArray<CanvasNode>) {
  for (const node of nodes) {
    if (owningProject(node.threadRef) === null) continue;
    const { threadRef } = node;
    const { environmentId, threadId } = threadRef;
    if (node.kind === "terminal") {
      const { terminalId } = node;
      void runAtomCommand(appAtomRegistry, terminalEnvironment.close, {
        environmentId,
        input: { threadId, terminalId, deleteHistory: true },
      });
    } else if (node.kind === "browser") {
      const { tabId } = node;
      void closePreviewSession({
        closePreview: (input) => runAtomCommand(appAtomRegistry, previewEnvironment.close, input),
        snapshot: readThreadPreviewState(threadRef).sessions[tabId] ?? null,
        tabId,
        threadRef,
      });
    }
  }
}
