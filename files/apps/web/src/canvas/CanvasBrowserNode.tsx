import { AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import { T, useGT } from "gt-react";
import { GlobeIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";

import { usePreviewAvailable } from "../browser/previewRuntime";
import { closePreviewSession } from "../components/preview/closePreviewSession";
import { FaviconImage } from "../components/preview/PreviewFaviconIcon";
import { usePreviewSession } from "../components/preview/usePreviewSession";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../components/ui/empty";
import { useFaviconForThreadUrl } from "../browserFaviconStore";
import { normalizeHistoryUrl } from "../browserHistoryStore";
import { readLocalApi } from "../localApi";
import { previewNavStatus, useThreadPreviewState } from "../previewStateStore";
import { previewEnvironment } from "../state/preview";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import type { CanvasBrowserNode as BrowserNode } from "./canvas.logic";
import { CanvasPageContext } from "./canvasBrowserLayer";
import { CanvasNodeFrame } from "./CanvasNodeFrame";
import { reopenPage } from "./canvasOpen";
import { removeNode, showPage } from "./canvasStore";
import { useCanvasThread, useNodeChat } from "./useCanvasThread";

const PreviewView = lazy(() =>
  import("../components/preview/PreviewView").then((module) => ({ default: module.PreviewView })),
);

/** Its tab was closed, by an agent or with the app. */
function ClosedPage({ node }: { readonly node: BrowserNode }) {
  const [opening, setOpening] = useState(false);
  const reopen = () => {
    setOpening(true);
    void reopenPage(node).finally(() => setOpening(false));
  };
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>
          <T>This browser tab is closed</T>
        </EmptyTitle>
        {node.url ? <EmptyDescription className="break-all">{node.url}</EmptyDescription> : null}
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" disabled={opening} onClick={reopen}>
          {node.url ? <T>Reopen page</T> : <T>Open browser</T>}
        </Button>
      </EmptyContent>
    </Empty>
  );
}

function CanvasPageView({
  node,
  open,
  hidden,
}: {
  readonly node: BrowserNode;
  readonly open: boolean;
  readonly hidden: boolean;
}) {
  const { environmentId } = node.threadRef;
  const available = usePreviewAvailable(environmentId);
  const permitted = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const chatRef = useNodeChat(node.threadRef);
  if (!available || !permitted) {
    return (
      <p className="m-auto max-w-sm p-8 text-center text-sm text-muted-foreground">
        <T>The browser is not available here.</T>
      </p>
    );
  }
  if (!open) return <ClosedPage node={node} />;
  return (
    // The attribute gives the page the browser's own shortcuts.
    <div data-preview-panel-mode="canvas" className="flex min-h-0 flex-1 flex-col">
      <CanvasPageContext value={node.id}>
        <Suspense fallback={null}>
          <PreviewView
            threadRef={node.threadRef}
            composerTarget={chatRef}
            tabId={node.tabId}
            visible={!hidden}
          />
        </Suspense>
      </CanvasPageContext>
    </div>
  );
}

export function CanvasBrowserNode({ node }: { readonly node: BrowserNode }) {
  const gt = useGT();
  const { id, threadRef, tabId } = node;
  const { project, title: ownerTitle, ownerLabel } = useCanvasThread(threadRef);
  usePreviewSession(threadRef);
  const { sessions, desktopByTabId, listLoaded } = useThreadPreviewState(threadRef);
  const closePreview = useAtomCommand(previewEnvironment.close, "preview close");
  const snapshot = sessions[tabId] ?? null;
  const status = previewNavStatus(snapshot, desktopByTabId[tabId] ?? null);
  const page = status._tag === "Idle" ? null : status;
  const pageUrl = page?.url ?? null;
  const url = pageUrl ?? node.url;
  const favicon = useFaviconForThreadUrl(threadRef, url ?? "");
  const title = page?.title || url || gt`Browser`;
  const saved = node.url;
  // As browser history does, leaves out a user name and password in the address.
  const savable = pageUrl === null ? null : normalizeHistoryUrl(pageUrl);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves the page the tab is on, so the node can open it again after the tab is gone
  useEffect(() => {
    if (savable !== null && savable !== saved) showPage(id, { url: savable });
  }, [id, savable, saved]);

  const close = async () => {
    const isAgents = desktopByTabId[tabId]?.controller === "agent";
    const confirmed =
      !isAgents ||
      (await readLocalApi()?.dialogs.confirm(gt`Close browser while the agent is using it?`, {
        variant: "destructive",
      }));
    if (!confirmed) return;
    if (snapshot) void closePreviewSession({ closePreview, snapshot, tabId, threadRef });
    removeNode(id);
  };
  const icon = (
    <FaviconImage
      sources={[favicon]}
      fallback={<GlobeIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
      className="size-3.5 shrink-0 rounded-sm object-contain"
    />
  );

  return (
    <CanvasNodeFrame
      node={node}
      title={title}
      available={snapshot !== null || listLoaded}
      leading={icon}
      trailing={
        <span className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">
          {ownerLabel}
        </span>
      }
      closeLabel={gt`Close browser`}
      onClose={() => void close()}
      card={{
        overline: (
          <>
            {project ? <ProjectFavicon project={project} /> : null}
            <span className="truncate">{ownerTitle}</span>
          </>
        ),
        badge: icon,
        details: <span className="truncate">{url}</span>,
      }}
    >
      {({ hidden }) => <CanvasPageView node={node} open={snapshot !== null} hidden={hidden} />}
    </CanvasNodeFrame>
  );
}
