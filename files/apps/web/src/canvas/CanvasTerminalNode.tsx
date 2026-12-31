import { useAtomValue } from "@effect/atom-react";
import { AuthTerminalReadScope } from "@t3tools/contracts/auth";
import { projectScriptRuntimeEnv } from "@t3tools/shared/projectScripts";
import { resolveTerminalSessionLabel } from "@t3tools/shared/terminalLabelsCopy";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { SquareTerminalIcon } from "lucide-react";
import { lazy, Suspense } from "react";

import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../appearanceFonts";
import { resolveTerminalWorktreePath } from "../components/ChatView.logic";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { useThreadTerminalActions } from "../components/terminal/useThreadTerminalActions";
import { useComposerDraftStore } from "../composerDraftStore";
import { useLocalStorage } from "../hooks/useLocalStorage";
import type { TerminalContextSelection } from "../lib/terminalContext";
import { confirmTerminalClose } from "../lib/terminalCloseConfirm";
import { cn, randomUUID } from "../lib/utils";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { useKnownTerminalSessions } from "../state/terminalSessions";
import { type CanvasTerminalNode as TerminalNode, owningProject } from "./canvas.logic";
import { CanvasNodeFrame } from "./CanvasNodeFrame";
import { removeNode } from "./canvasStore";
import { useCanvasThread, useNodeChat } from "./useCanvasThread";

const TerminalViewport = lazy(() =>
  import("../components/ThreadTerminalDrawer").then((module) => ({
    default: module.TerminalViewport,
  })),
);

export function CanvasTerminalNode({ node }: { readonly node: TerminalNode }) {
  const gt = useGT();
  const messages = useMessages();
  const { threadRef, terminalId } = node;
  const { environmentId, threadId } = threadRef;
  const thread = useCanvasThread(threadRef);
  const { project, ownerLabel } = thread;
  const chatRef = useNodeChat(threadRef);
  const canRead = useEnvironmentScope(environmentId, AuthTerminalReadScope);
  const sessions = useKnownTerminalSessions({ environmentId, threadId });
  const summary =
    sessions?.find((session) => session.target.terminalId === terminalId)?.state.summary ?? null;
  const label = resolveTerminalSessionLabel(terminalId, summary, messages);
  const busy = summary?.hasRunningSubprocess === true;
  const { closeTerminalSession } = useThreadTerminalActions(threadRef);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );

  // The folder it started in; a thread can move to a worktree later.
  const worktreePath = resolveTerminalWorktreePath({
    launchContext: null,
    summary,
    threadWorktreePath: thread.worktreePath,
  });
  const cwd = summary?.cwd ?? thread.cwd;

  const close = () => {
    closeTerminalSession(terminalId);
    removeNode(node.id);
  };
  const requestClose = () => {
    // Nothing is running for a thread that is gone.
    if ((thread.shell === null && owningProject(threadRef) === null) || summary === null) {
      close();
      return;
    }
    void confirmTerminalClose([label], window).then((confirmed) => {
      if (confirmed) close();
    });
  };
  const addToChat = (selection: TerminalContextSelection) =>
    useComposerDraftStore.getState().addTerminalContexts(chatRef, [
      {
        ...selection,
        id: randomUUID(),
        threadId: chatRef.threadId,
        createdAt: new Date().toISOString(),
      },
    ]);
  const icon = (
    <SquareTerminalIcon
      aria-hidden
      className={cn("size-3.5 shrink-0", busy ? "text-info-foreground" : "text-muted-foreground")}
    />
  );

  return (
    <CanvasNodeFrame
      node={node}
      title={label}
      // Its folder is only certain once the server has said which terminals are running.
      available={project !== null && cwd !== null && (sessions !== null || !canRead)}
      leading={icon}
      trailing={
        <span className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">
          {ownerLabel}
        </span>
      }
      closeLabel={gt`Close terminal`}
      onClose={requestClose}
      card={{
        overline: (
          <>
            {project ? <ProjectFavicon project={project} /> : null}
            <span className="truncate">{thread.title}</span>
          </>
        ),
        badge: icon,
        badgeLabel: busy ? (
          <span className="text-xs text-info-foreground">
            <T>Running</T>
          </span>
        ) : null,
        details: <span className="truncate font-mono">{cwd}</span>,
      }}
    >
      {({ hidden }) =>
        project && cwd ? (
          // The attribute gives the terminal its keys ahead of the app's shortcuts.
          <div data-terminal-owner="right-panel" className="min-h-0 flex-1">
            <Suspense fallback={null}>
              <TerminalViewport
                advancedTypography={advancedTypography}
                threadRef={threadRef}
                threadId={threadId}
                terminalId={terminalId}
                terminalLabel={label}
                cwd={cwd}
                worktreePath={worktreePath}
                runtimeEnv={projectScriptRuntimeEnv({
                  project: { cwd: project.workspaceRoot },
                  worktreePath,
                })}
                onSessionExited={close}
                onAddTerminalContext={addToChat}
                visible={!hidden}
                keybindings={keybindings}
              />
            </Suspense>
          </div>
        ) : null
      }
    </CanvasNodeFrame>
  );
}
