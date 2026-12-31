import { msg, T, useGT, useMessages, Var } from "gt-react";
import { FrameIcon } from "lucide-react";
import { type KeyboardEvent, useState } from "react";

import { ThreadRenameInput } from "../components/sidebar/SidebarThreadRow";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useSidebarMobile } from "../components/ui/sidebar";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../contextMenuSource";
import { cn } from "../lib/utils";
import { readLocalApi } from "../localApi";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { textDirection } from "../textDirection";
import { type Canvas, canvasesOf, owningProject } from "./canvas.logic";
import { useCanvasActions, useOpenCanvasId } from "./canvasNavigation";
import { renameCanvas, useCanvasLayout } from "./canvasStore";

function useCloseMobileSidebar() {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  return () => {
    if (isMobile) setOpenMobile(false);
  };
}

function SidebarCanvasRow({
  canvas,
  active,
  parent,
}: {
  readonly canvas: Canvas;
  readonly active: boolean;
  readonly parent: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const actions = useCanvasActions();
  const closeMobileSidebar = useCloseMobileSidebar();
  // The name being typed, or null while it is not being renamed.
  const [draftName, setDraftName] = useState<string | null>(null);
  const { id, name, nodes } = canvas;

  const open = () => {
    closeMobileSidebar();
    actions.open(id);
  };
  const commitRename = () => {
    const next = draftName?.trim();
    if (next) renameCanvas(id, next);
    setDraftName(null);
  };
  const remove = async () => {
    const confirmed =
      nodes.length === 0 ||
      (await readLocalApi()?.dialogs.confirm(
        [
          m(msg`Delete canvas "${{ name }}"?`),
          m(
            nodes.some(
              (node) =>
                owningProject(node.threadRef) !== null &&
                (node.kind === "terminal" || node.kind === "browser"),
            )
              ? msg(
                  "Its threads stay as they are. The project's terminals and browser tabs on it close.",
                )
              : msg`Its threads, terminals and browser tabs stay as they are.`,
          ),
        ].join("\n"),
        { variant: "destructive" },
      ));
    if (confirmed) await actions.remove(id);
  };
  const showMenu = async (
    position: { x: number; y: number },
    source: ReturnType<typeof contextMenuSourceOf>,
  ) => {
    const clicked = await readLocalApi()?.contextMenu.show(
      [
        { id: "rename", label: gt`Rename canvas` },
        { id: "delete", label: gt`Delete canvas`, destructive: true, icon: "trash" },
      ],
      position,
      source,
    );
    if (clicked === "rename") setDraftName(name);
    if (clicked === "delete") await remove();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    openContextMenuFromKeyboard(event);
    if (event.key === "F2") {
      event.preventDefault();
      setDraftName(name);
    }
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    open();
  };

  return (
    <li className="list-none">
      <div
        role="button"
        tabIndex={0}
        data-testid="sidebar-row-canvas"
        data-sidebar-row={`canvas:${id}`}
        data-sidebar-parent={parent}
        aria-label={gt`Canvas: ${{ name }}`}
        aria-current={active ? "page" : undefined}
        className={cn(
          // As a thread's row in a folder, with the icon in the space before its title.
          "flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md ps-9 pe-2.5 text-left text-sidebar-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          active
            ? "bg-sidebar-row-active light:ring-1 light:ring-sidebar-border/70 light:ring-inset forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid"
            : "hover:bg-sidebar-row-hover",
        )}
        onClick={open}
        onDoubleClick={() => setDraftName(name)}
        onKeyDown={handleKeyDown}
        onContextMenu={(event) => {
          event.preventDefault();
          void showMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
        }}
      >
        <FrameIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
        {draftName === null ? (
          <span className="min-w-0 flex-1 truncate text-sm font-medium" dir={textDirection(name)}>
            {name}
          </span>
        ) : (
          <ThreadRenameInput
            label={gt`Canvas name`}
            title={draftName}
            onTitleChange={setDraftName}
            onCommit={commitRename}
            onCancel={() => setDraftName(null)}
          />
        )}
      </div>
    </li>
  );
}

/** A project's canvases, above its threads. A closed folder still lists the one on screen. */
export function SidebarCanvasRows({
  group,
  collapsed,
  parent,
}: {
  readonly group: SidebarProjectSnapshot;
  readonly collapsed: boolean;
  /** The folder's row, for the sidebar's keyboard navigation. */
  readonly parent: string;
}) {
  const canvases = useCanvasLayout((state) => state.canvases);
  const openId = useOpenCanvasId();
  return canvasesOf(canvases, group)
    .filter((canvas) => !collapsed || canvas.id === openId)
    .map((canvas) => (
      <SidebarCanvasRow
        key={canvas.id}
        canvas={canvas}
        active={canvas.id === openId}
        parent={parent}
      />
    ));
}

export function NewCanvasButton({
  group,
  rowId,
}: {
  readonly group: SidebarProjectSnapshot;
  readonly rowId: string;
}) {
  const gt = useGT();
  const actions = useCanvasActions();
  const closeMobileSidebar = useCloseMobileSidebar();
  return (
    <SharedTooltipTrigger
      render={
        <Button
          data-sidebar-action-for={rowId}
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`New canvas in ${{ project: group.displayName }}`}
          onClick={() => {
            closeMobileSidebar();
            actions.add(group);
          }}
        />
      }
      label={
        <T>
          New canvas in <Var>{group.displayName}</Var>
        </T>
      }
    >
      <FrameIcon aria-hidden />
    </SharedTooltipTrigger>
  );
}
