import { type CSSProperties, createContext, useContext } from "react";

import type { Rect } from "./canvas.logic";
import { useCanvasView } from "./canvasStore";

/**
 * Where a page goes on the canvas. A desktop page cannot be inside its node: it is a web view in a
 * layer of its own, which has to be drawn as if it were.
 */
export interface CanvasPagePlacement {
  /** The canvas on screen, which the page may not leave. */
  readonly surface: Rect;
  /** The page's top-left corner in the world. */
  readonly x: number;
  readonly y: number;
  /** The part of the page no other node covers, or null for all of it. */
  readonly clipPath: string | null;
  /** Whether the page takes the pointer; it is the canvas's otherwise. */
  readonly interactive: boolean;
}

/** The browser node a page is in, or null for a page that is not on the canvas. */
export const CanvasPageContext = createContext<string | null>(null);

/** Whether the user is working in another node, so browser shortcuts are not for this page. */
export function useIsIdleOnCanvas(): boolean {
  const nodeId = useContext(CanvasPageContext);
  return useCanvasView((state) => nodeId !== null && state.activeId !== nodeId);
}

/** Above the canvas, below its controls and everything that opens over the app. */
const PAGE_Z_INDEX = 1;

/** Keeps a layer's `--canvas-*` properties on the viewport, so panning renders no React. */
export function followCanvas(layer: HTMLElement | null): (() => void) | undefined {
  if (!layer) return undefined;
  const draw = () => {
    const { x, y, zoom } = useCanvasView.getState().viewport;
    layer.style.setProperty("--canvas-x", `${x}px`);
    layer.style.setProperty("--canvas-y", `${y}px`);
    layer.style.setProperty("--canvas-zoom", String(zoom));
  };
  draw();
  return useCanvasView.subscribe((state, previous) => {
    if (state.viewport !== previous.viewport) draw();
  });
}

/** The layer: a window the size of the canvas. */
export const pageLayerStyle = ({ surface }: CanvasPagePlacement): CSSProperties => ({
  left: surface.x,
  top: surface.y,
  width: surface.width,
  height: surface.height,
  zIndex: PAGE_Z_INDEX,
  // Unlike `hidden`, focus inside cannot scroll it.
  overflow: "clip",
  backgroundColor: "transparent",
  pointerEvents: "none",
});

/** The page in that layer. */
export const pageStyle = ({ x, y, clipPath, interactive }: CanvasPagePlacement): CSSProperties => ({
  position: "absolute",
  top: 0,
  left: 0,
  transformOrigin: "0 0",
  transform: `translate(var(--canvas-x), var(--canvas-y)) scale(var(--canvas-zoom)) translate(${x}px, ${y}px)`,
  // The node's own rounded corners, inside its border.
  borderRadius: "0 0 11px 11px",
  overflow: "clip",
  pointerEvents: interactive ? "auto" : "none",
  ...(clipPath === null ? {} : { clipPath: `path("${clipPath}")` }),
});
