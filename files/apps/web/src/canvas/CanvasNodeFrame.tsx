import { XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { focusTerminal } from "../lib/terminalFocus";
import { cn } from "../lib/utils";
import { textDirection } from "../textDirection";
import { type CanvasNode, focusViewport, LIVE_ZOOM } from "./canvas.logic";
import { type ResizeEdge, startNodeDrag } from "./canvasGestures";
import { activateNode, setViewport, useCanvasView } from "./canvasStore";

/** Below this a card has room for its status and title only. */
const COMPACT_ZOOM = 0.3;

export function focusNode(node: CanvasNode) {
  activateNode(node.id);
  setViewport(focusViewport(node, useCanvasView.getState().size));
  if (node.kind === "terminal") focusTerminal(node.threadRef, node.terminalId);
}

export function NodeAction({
  label,
  onClick,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button variant="ghost-muted" size="icon-xs" aria-label={label} onClick={onClick}>
          {children}
        </Button>
      }
      label={label}
    />
  );
}

interface NodeCardProps {
  readonly node: CanvasNode;
  readonly title: string;
  /** The line above the title, usually the project. */
  readonly overline: ReactNode;
  readonly badge?: ReactNode;
  /** Beside the badge, while there is room for it. */
  readonly badgeLabel?: ReactNode;
  readonly details: ReactNode;
  readonly onClose: () => void;
}

/** What a node shows from afar. */
function NodeCard({ node, title, overline, badge, badgeLabel, details, onClose }: NodeCardProps) {
  const compact = useCanvasView((state) => state.viewport.zoom < COMPACT_ZOOM);
  return (
    <button
      type="button"
      className="absolute inset-0 cursor-grab overflow-hidden rounded-[inherit] bg-card text-start text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing"
      onPointerDown={(event) => startNodeDrag(event, node)}
      onDoubleClick={() => focusNode(node)}
      onKeyDown={(event) => {
        if (event.key === "Enter") focusNode(node);
        if (event.key === "Delete" || event.key === "Backspace") onClose();
      }}
    >
      {/* Undoes the canvas zoom, so the text reads the same size from any distance. */}
      <span
        className={cn(
          "absolute top-0 left-0 flex origin-top-left flex-col",
          compact ? "gap-1 p-2" : "gap-2 p-4",
        )}
        style={{
          width: "calc(100% * var(--canvas-zoom))",
          height: "calc(100% * var(--canvas-zoom))",
          transform: "scale(calc(1 / var(--canvas-zoom)))",
        }}
      >
        {compact ? null : (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {overline}
          </span>
        )}
        <span
          className={cn(
            "line-clamp-3 shrink-0 font-medium wrap-anywhere",
            compact ? "text-xs" : "text-sm",
          )}
          dir={textDirection(title)}
        >
          {title}
        </span>
        {badge ? (
          <span className="flex shrink-0 items-center gap-1.5">
            {badge}
            {compact ? null : badgeLabel}
          </span>
        ) : null}
        {compact ? null : (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {details}
          </span>
        )}
      </span>
    </button>
  );
}

const RESIZE_HANDLES: ReadonlyArray<{ readonly edge: ResizeEdge; readonly className: string }> = [
  { edge: "right", className: "inset-y-0 -right-1.5 w-3 cursor-ew-resize" },
  { edge: "bottom", className: "inset-x-0 -bottom-1.5 h-3 cursor-ns-resize" },
  { edge: "corner", className: "-right-2 -bottom-2 size-5 cursor-nwse-resize" },
];

/** A node's frame: its live content up close, or a card from afar. */
export function CanvasNodeFrame({
  node,
  title,
  available,
  leading,
  trailing,
  actions,
  closeLabel,
  onClose,
  card,
  children,
}: {
  readonly node: CanvasNode;
  readonly title: string;
  /** Whether there is anything live to show. */
  readonly available: boolean;
  readonly leading: ReactNode;
  readonly trailing?: ReactNode;
  readonly actions?: ReactNode;
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly card: Pick<NodeCardProps, "overline" | "badge" | "badgeLabel" | "details">;
  /** The live content, told whether it is behind the card and whether the user is in it. */
  readonly children: (state: { readonly hidden: boolean; readonly active: boolean }) => ReactNode;
}) {
  const rect = useCanvasView((state) =>
    state.dragging?.id === node.id ? state.dragging.rect : node,
  );
  const active = useCanvasView((state) => state.activeId === node.id);
  const warm = useCanvasView((state) => state.warmIds.includes(node.id));
  const near = useCanvasView((state) => state.viewport.zoom >= LIVE_ZOOM);
  const live = near && warm && available;

  return (
    <section
      aria-label={title}
      data-canvas-node={node.id}
      data-canvas-kind={node.kind}
      className={cn(
        "group/node absolute flex flex-col rounded-xl border bg-background shadow-lg/10",
        active ? "border-ring" : "border-border",
      )}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        zIndex: node.z,
      }}
      // Capture, so a click into the content also picks its node.
      onPointerDownCapture={(event) => {
        if (event.button === 0) activateNode(node.id);
      }}
    >
      {available && warm ? (
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]",
            !live && "invisible",
          )}
          inert={!live}
        >
          <div
            className="flex h-9 shrink-0 cursor-grab items-center gap-2 border-b border-border bg-card pr-1 pl-3 select-none active:cursor-grabbing"
            onPointerDown={(event) => {
              if (event.target instanceof Element && event.target.closest("button")) return;
              startNodeDrag(event, node);
            }}
            onDoubleClick={() => focusNode(node)}
          >
            {leading}
            <h2 className="min-w-0 flex-1 truncate text-xs font-medium" dir={textDirection(title)}>
              {title}
            </h2>
            {trailing}
            {actions}
            <NodeAction label={closeLabel} onClick={onClose}>
              <XIcon />
            </NodeAction>
          </div>
          {children({ hidden: !live, active })}
        </div>
      ) : null}
      {live ? null : (
        <>
          <NodeCard node={node} title={title} onClose={onClose} {...card} />
          <div
            className="absolute top-0 right-0 origin-top-right p-1.5 opacity-0 group-focus-within/node:opacity-100 group-hover/node:opacity-100"
            style={{ transform: "scale(calc(1 / var(--canvas-zoom)))" }}
          >
            <Button variant="ghost-muted" size="icon-xs" aria-label={closeLabel} onClick={onClose}>
              <XIcon />
            </Button>
          </div>
        </>
      )}
      {RESIZE_HANDLES.map(({ edge, className }) => (
        <div
          key={edge}
          aria-hidden
          className={cn("absolute touch-none", className)}
          onPointerDown={(event) => startNodeDrag(event, node, edge)}
        />
      ))}
    </section>
  );
}
