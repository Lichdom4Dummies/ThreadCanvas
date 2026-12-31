import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
  AuthTerminalOperateScope,
} from "@t3tools/contracts/auth";
import { type ScopedProjectRef, type ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import { MaximizeIcon, MinusIcon, PlusIcon, SquarePenIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { usePreviewAvailable } from "../browser/previewRuntime";
import { threadContextDropTargetProps } from "../components/chat/threadContextDrag";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../components/ui/empty";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "../components/ui/menu";
import { Popover, PopoverPopup } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarInset } from "../components/ui/sidebar";
import { toastManager } from "../components/ui/toast";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { useStableCallback } from "../hooks/useStableCallback";
import type { contextMenuSourceOf } from "../contextMenuSource";
import { shortcutLabelForCommand } from "../keybindings";
import { isCommandPaletteOpen } from "../commandPaletteBus";
import { readLocalApi } from "../localApi";
import { registerCommands } from "../shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { textDirection } from "../textDirection";
import {
  type Canvas,
  type CanvasNodeKind,
  isInProject,
  type Point,
  type ProjectGroup,
  projectGroupOf,
  projectOwnerRef,
  toWorld,
} from "./canvas.logic";
import { attachCanvas, fitAll, resetZoom, zoomBy } from "./canvasGestures";
import { addThreads, useCanvasView } from "./canvasStore";
import { useChatForProjectNodes, useNewCanvasThread } from "./canvasDrafts";
import { focusNode } from "./CanvasNodeFrame";
import { CanvasNodeView } from "./CanvasNodeView";
import { openBrowser, openFiles, openTerminal } from "./canvasOpen";
import { CanvasThreadPicker, KIND_ICONS, usePickableThreads } from "./CanvasThreadPicker";
import { useCanvasPanelRequests } from "./useCanvasPanelRequests";

const RECENT_THREADS = 6;
const ZOOM_STEP = 1.25;

/** The world point under a point of the screen. */
function toWorldPoint(at: Point): Point | undefined {
  const bounds = document.querySelector("[data-canvas-surface]")?.getBoundingClientRect();
  return (
    bounds &&
    toWorld({ x: at.x - bounds.left, y: at.y - bounds.top }, useCanvasView.getState().viewport)
  );
}

function ZoomControls() {
  const gt = useGT();
  const percent = useCanvasView((state) => Math.round(state.viewport.zoom * 100));
  return (
    <div className="absolute right-3 bottom-3 z-10 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 shadow-sm">
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Zoom out`}
            onClick={() => zoomBy(1 / ZOOM_STEP)}
          >
            <MinusIcon />
          </Button>
        }
        label={gt`Zoom out`}
      />
      <SharedTooltipTrigger
        render={
          <Button variant="ghost" size="sm" onClick={resetZoom}>
            <span className="w-9 text-center tabular-nums">{percent}%</span>
          </Button>
        }
        label={gt`Zoom to 100% (Shift+0)`}
      />
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Zoom in`}
            onClick={() => zoomBy(ZOOM_STEP)}
          >
            <PlusIcon />
          </Button>
        }
        label={gt`Zoom in`}
      />
      <SharedTooltipTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label={gt`Show everything`} onClick={fitAll}>
            <MaximizeIcon />
          </Button>
        }
        label={gt`Show everything (Shift+1)`}
      />
    </div>
  );
}

function EmptyCanvas({
  group,
  onAdd,
  onNewThread,
}: {
  readonly group: ProjectGroup;
  readonly onNewThread: (() => void) | undefined;
  readonly onAdd: () => void;
}) {
  const recent = usePickableThreads()
    .filter(
      (thread) =>
        thread.settledAt === null &&
        thread.snoozedUntil === null &&
        isInProject(group, scopeProjectRef(thread.environmentId, thread.projectId)),
    )
    .slice(0, RECENT_THREADS);
  return (
    // Lets a right-click or a dropped thread through to the canvas underneath.
    <Empty className="pointer-events-none absolute inset-0">
      <EmptyHeader>
        <EmptyTitle>
          <T>This canvas is empty</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>
            Start a thread here, drag threads in from the sidebar, or right-click anywhere to add a
            terminal, files or a browser.
          </T>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="pointer-events-auto flex-row justify-center">
        {onNewThread ? (
          <Button size="sm" onClick={onNewThread}>
            <T>New thread</T>
          </Button>
        ) : null}
        {recent.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              addThreads(recent.map(({ environmentId, id }) => ({ environmentId, threadId: id })));
              fitAll();
            }}
          >
            <T>Add recent threads</T>
          </Button>
        ) : null}
        <Button size="sm" variant="outline" onClick={onAdd}>
          <T>Choose a thread</T>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** Has T3's New thread shortcuts start one here while the canvas is open. */
function useNewThreadShortcut(startThread: (() => void) | undefined) {
  const start = useEffectEvent((event: KeyboardEvent) => {
    if (startThread === undefined) return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) startThread();
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the shortcuts' handler while the canvas is on screen
  useEffect(
    () =>
      registerCommands(
        { "chat.new": (event) => start(event), "chat.newLocal": (event) => start(event) },
        { when: () => !isCommandPaletteOpen() },
      ),
    [],
  );
}

export function CanvasPage({ canvas }: { readonly canvas: Canvas }) {
  const gt = useGT();
  const { id, name, nodes, projectRef } = canvas;
  const group = projectGroupOf(useSidebarProjectGroups(), projectRef);
  const project = "displayName" in group ? group : null;
  const canOperateBrowser = useEnvironmentScope(projectRef.environmentId, AuthPreviewOperateScope);
  const canUseBrowser = usePreviewAvailable(projectRef.environmentId) && canOperateBrowser;
  const canUseTerminal = useEnvironmentScope(projectRef.environmentId, AuthTerminalOperateScope);
  const canStartThread = useEnvironmentScope(
    projectRef.environmentId,
    AuthOrchestrationOperateScope,
  );
  const newCanvasThread = useNewCanvasThread();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  useCanvasPanelRequests();
  useChatForProjectNodes();
  const [addButton, setAddButton] = useState<HTMLButtonElement | null>(null);
  // Where the picker opened: a screen point, or null for the Add button.
  const [picker, setPicker] = useState<{ readonly at: Point | null } | null>(null);

  const addTo = async (threadRef: ScopedThreadRef, kind: CanvasNodeKind, at: Point | null) => {
    const point = at ? toWorldPoint(at) : undefined;
    if (kind === "files") openFiles(threadRef, null, { at: point });
    else if (kind === "thread") {
      const [node] = addThreads([threadRef], point);
      if (node) focusNode(node);
    } else {
      const opened =
        kind === "terminal"
          ? openTerminal(threadRef, point) !== null
          : await openBrowser(threadRef, point);
      if (opened) return;
      toastManager.add({
        type: "error",
        title:
          kind === "terminal"
            ? gt`Couldn't open a terminal there`
            : gt`Couldn't open a browser there`,
      });
    }
  };
  const addNew = (owner: ScopedProjectRef, kind: CanvasNodeKind, at: Point | null) => {
    if (kind === "thread") void newCanvasThread({ at: at ? toWorldPoint(at) : undefined })(owner);
    else void addTo(projectOwnerRef(owner), kind, at);
  };
  const startThread =
    project && canStartThread
      ? () => {
          setPicker(null);
          addNew(projectRef, "thread", null);
        }
      : undefined;
  useNewThreadShortcut(startThread);
  const threadShortcut = shortcutLabelForCommand(keybindings, "chat.new");
  // What a click adds, for the canvas's own project.
  const additions = project
    ? [
        ...(canStartThread
          ? [{ kind: "thread" as const, label: gt`New thread`, icon: "message-square" }]
          : []),
        ...(canUseTerminal
          ? [{ kind: "terminal" as const, label: gt`New terminal`, icon: "square-terminal" }]
          : []),
        { kind: "files" as const, label: gt`New file browser`, icon: "folder-tree" },
        ...(canUseBrowser
          ? [{ kind: "browser" as const, label: gt`New web browser`, icon: "globe" }]
          : []),
      ]
    : [];
  const otherLabel = gt`From another thread or project…`;
  const showAddMenu = useStableCallback(
    async (at: Point, source: ReturnType<typeof contextMenuSourceOf>) => {
      const picked = await readLocalApi()?.contextMenu.show(
        [
          ...additions.map(({ kind, label, icon }) => ({ id: kind, label, icon })),
          { id: "other" as const, label: otherLabel, separatorBefore: additions.length > 0 },
        ],
        at,
        source,
      );
      if (picked === "other") setPicker({ at });
      else if (picked) addNew(projectRef, picked, at);
    },
  );
  // Created once so re-renders never rewire the canvas.
  const [surfaceRef] = useState(() => (surface: HTMLDivElement | null) => {
    const world = surface?.querySelector<HTMLElement>("[data-canvas-world]");
    if (!surface || !world) return undefined;
    return attachCanvas(id, surface, world, (at, source) => void showAddMenu(at, source));
  });
  const at = picker?.at ?? null;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron} className="border-b border-border">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          {project ? (
            <>
              <ProjectFavicon project={project} />
              <span className="min-w-0 truncate text-muted-foreground">{project.displayName}</span>
              <span aria-hidden className="text-muted-foreground">
                /
              </span>
            </>
          ) : null}
          <h1 className="min-w-0 truncate font-medium" dir={textDirection(name)}>
            {name}
          </h1>
        </div>
        {startThread ? (
          <SharedTooltipTrigger
            render={
              <Button size="sm" variant="outline" onClick={startThread}>
                <SquarePenIcon />
                <T>New thread</T>
              </Button>
            }
            label={[gt`New thread on this canvas`, threadShortcut].filter(Boolean).join(" · ")}
          />
        ) : null}
        <Menu>
          <MenuTrigger render={<Button ref={setAddButton} size="sm" variant="outline" />}>
            <PlusIcon />
            <T>Add</T>
          </MenuTrigger>
          <MenuPopup align="end">
            {additions.map(({ kind, label }) => {
              const Icon = KIND_ICONS[kind];
              return (
                <MenuItem key={kind} onClick={() => addNew(projectRef, kind, null)}>
                  <Icon />
                  {label}
                  {kind === "thread" && threadShortcut ? (
                    <MenuShortcut>{threadShortcut}</MenuShortcut>
                  ) : null}
                </MenuItem>
              );
            })}
            {additions.length > 0 ? <MenuSeparator /> : null}
            <MenuItem inset onClick={() => setPicker({ at: null })}>
              {otherLabel}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </WorkspacePageHeader>
      <div className="relative min-h-0 flex-1">
        <div
          ref={surfaceRef}
          data-canvas-surface
          aria-label={name}
          role="region"
          className="group/canvas absolute inset-0 touch-none overflow-hidden data-grabbing:cursor-grabbing data-[thread-context-over]:ring-2 data-[thread-context-over]:ring-ring data-[thread-context-over]:ring-inset"
          {...threadContextDropTargetProps()}
        >
          <div data-canvas-world className="absolute top-0 left-0 size-0 origin-top-left">
            {nodes.map((node) => (
              <CanvasNodeView key={node.id} node={node} />
            ))}
          </div>
          {/* Holding space pans from anywhere, chats included. */}
          <div className="absolute inset-0 z-10 hidden cursor-grab group-data-grab/canvas:block group-data-grabbing/canvas:cursor-grabbing" />
        </div>
        {nodes.length === 0 ? (
          <EmptyCanvas
            group={group}
            onAdd={() => setPicker({ at: null })}
            onNewThread={startThread}
          />
        ) : null}
        <ZoomControls />
      </div>
      <Popover open={picker !== null} onOpenChange={(open) => (open ? undefined : setPicker(null))}>
        <PopoverPopup
          width="lg"
          padding="none"
          align={at ? "start" : "end"}
          anchor={at ? { getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) } : addButton}
        >
          <CanvasThreadPicker
            group={group}
            projectRef={projectRef}
            canUseBrowser={canUseBrowser}
            onSelectThread={({ environmentId, id: threadId }, kind) => {
              setPicker(null);
              void addTo({ environmentId, threadId }, kind, at);
            }}
            onSelectProject={(owner, kind) => {
              setPicker(null);
              addNew(owner, kind, at);
            }}
          />
        </PopoverPopup>
      </Popover>
    </SidebarInset>
  );
}
