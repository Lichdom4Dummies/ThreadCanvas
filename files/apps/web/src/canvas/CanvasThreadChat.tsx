import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import ChatView from "../components/ChatView";
import { BackgroundThreadContext, HiddenThreadContext } from "../components/chat/backgroundThread";
import { useThreadTerminalActions } from "../components/terminal/useThreadTerminalActions";
import { toastManager } from "../components/ui/toast";
import { PoppedOutThreadState } from "../components/ThreadPopoutHost";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { ComposerHandleContext } from "../composerHandleContext";
import { type ToolCallDiffTarget, useDiffPanelStore } from "../diffPanelStore";
import type { SideChatParentPanel } from "../lib/sideChatPane";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { readThreadShell } from "../state/entities";
import { useThreadPopout } from "../threadPopoutStore";
import { buildThreadRouteParams } from "../threadRoutes";
import { useNewCanvasThread } from "./canvasDrafts";
import { openIdleTerminal } from "./canvasOpen";
import { UnreadThreadContext } from "./unreadThread";

export function useOpenThread(): (threadRef: ScopedThreadRef) => void {
  const navigate = useNavigate();
  return (threadRef) => {
    // A thread not sent yet has only its draft's page.
    const draftId =
      readThreadShell(threadRef) === null
        ? useComposerDraftStore.getState().getDraftIdByRef(threadRef)
        : null;
    if (draftId !== null) void navigate({ to: "/draft/$draftId", params: { draftId } });
    else
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  };
}

/**
 * A thread's own chat, composer included, as Workflows embeds it. Its commands run in a terminal
 * on the canvas. `useCanvasPanelRequests` handles what it opens in the side panel.
 */
export function CanvasThreadChat({
  threadRef,
  draftId,
  hidden,
  active,
}: {
  readonly threadRef: ScopedThreadRef;
  /** Its draft, until the server has the first message. */
  readonly draftId: DraftId | null;
  /** Kept mounted behind the status card. */
  readonly hidden: boolean;
  /** The user is working in it, which is what marks a thread read here. */
  readonly active: boolean;
}) {
  const gt = useGT();
  const openThread = useOpenThread();
  const { launchTerminal, writeToTerminal } = useThreadTerminalActions(threadRef);
  const newCanvasThread = useNewCanvasThread();
  const { environmentId, threadId } = threadRef;

  if (useThreadPopout(threadRef) !== undefined)
    return <PoppedOutThreadState threadRef={threadRef} />;
  const openToolDiff = (target: ToolCallDiffTarget) => {
    useDiffPanelStore.getState().selectToolCall(threadRef, target);
    const before = selectThreadRightPanelState(
      useRightPanelStore.getState().byThreadKey,
      threadRef,
    );
    useRightPanelStore.getState().open(threadRef, "diff");
    const now = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, threadRef);
    // Already on the diff, so nothing saw the panel open.
    if (before.isOpen && before.activeSurfaceId === now.activeSurfaceId) openThread(threadRef);
  };
  const runShellCommand = async (command: string) => {
    const terminalId = openIdleTerminal(threadRef);
    if (terminalId === null) return;
    const opened = await launchTerminal({ terminalId, place: () => undefined })?.result;
    if (opened?._tag !== "Success") return;
    await writeToTerminal(terminalId, `${command}\r`, () =>
      toastManager.add({
        type: "error",
        title: gt`Failed to run script "${{ name: gt`Chat code block` }}".`,
      }),
    );
  };
  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff,
    runShellCommand: (command) => void runShellCommand(command),
    startNewThread: newCanvasThread({ beside: threadRef }),
  };
  return (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <div
      data-side-chat-pane={threadId}
      className="flex min-h-0 flex-1 flex-col [container:canvas-chat/size]"
    >
      <BackgroundThreadContext value>
        <HiddenThreadContext value={hidden}>
          <ComposerHandleContext value={null}>
            <UnreadThreadContext value={hidden || !active}>
              <ChatView
                environmentId={environmentId}
                threadId={threadId}
                embedded={panel}
                {...(draftId === null ? { routeKind: "server" } : { routeKind: "draft", draftId })}
              />
            </UnreadThreadContext>
          </ComposerHandleContext>
        </HiddenThreadContext>
      </BackgroundThreadContext>
    </div>
  );
}
