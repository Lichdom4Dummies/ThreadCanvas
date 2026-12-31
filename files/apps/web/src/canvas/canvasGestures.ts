import type { PointerEvent as ReactPointerEvent } from "react";

import { THREAD_CONTEXT_DROP_EVENT } from "../components/chat/threadContextDrag";
import type { ThreadContextDropRef } from "../components/chat/threadContextDrop.logic";
import { contextMenuSourceOf } from "../contextMenuSource";
import { isEditableFocused } from "../lib/editableFocus";
import { observeResize } from "../lib/observeResize";
import {
  boundsOf,
  type CanvasNode,
  fitViewport,
  LIVE_ZOOM,
  NODE_SIZES,
  type Point,
  type Rect,
  toWorld,
  type Viewport,
  zoomAt,
} from "./canvas.logic";
import {
  activateNode,
  addThreads,
  closeCanvas,
  openCanvas,
  readNodes,
  placeNode,
  setCanvasSize,
  setViewport,
  useCanvasView,
} from "./canvasStore";

const DRAG_THRESHOLD_PX = 4;
const GRID_PX = 32;
/** Wheel events closer together than this are one gesture and keep going to the same place. */
const WHEEL_GESTURE_MS = 160;
const LINE_PX = 16;

export function zoomBy(factor: number) {
  const { viewport, size } = useCanvasView.getState();
  setViewport(zoomAt(viewport, { x: size.width / 2, y: size.height / 2 }, viewport.zoom * factor));
}

export function resetZoom() {
  zoomBy(1 / useCanvasView.getState().viewport.zoom);
}

export function fitAll() {
  const bounds = boundsOf(readNodes());
  if (bounds) setViewport(fitViewport(bounds, useCanvasView.getState().size));
}

/** Follows the pointer until it lifts. `onEnd` says whether it moved far enough to be a drag. */
function trackPointer(
  event: PointerEvent,
  onMove: (delta: Point) => void,
  onEnd: (dragged: boolean) => void,
) {
  const { pointerId, clientX, clientY } = event;
  const listeners = new AbortController();
  const { signal } = listeners;
  let dragged = false;
  useCanvasView.setState({ gesturing: true });
  const move = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    const delta = { x: next.clientX - clientX, y: next.clientY - clientY };
    if (!dragged && Math.hypot(delta.x, delta.y) < DRAG_THRESHOLD_PX) return;
    dragged = true;
    onMove(delta);
  };
  const end = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    listeners.abort();
    useCanvasView.setState({ gesturing: false });
    onEnd(dragged);
  };
  window.addEventListener("pointermove", move, { signal, capture: true });
  window.addEventListener("pointerup", end, { signal, capture: true });
  window.addEventListener("pointercancel", end, { signal, capture: true });
}

export type ResizeEdge = "right" | "bottom" | "corner";

/** Drags a node by its header or card, or resizes it by an edge. */
export function startNodeDrag(
  event: ReactPointerEvent<HTMLElement>,
  node: CanvasNode,
  edge?: ResizeEdge,
) {
  if (event.button !== 0) return;
  // Keeps the drag from selecting the text it passes over.
  event.preventDefault();
  activateNode(node.id);
  const { min } = NODE_SIZES[node.kind];
  let rect: Rect = node;
  trackPointer(
    event.nativeEvent,
    (delta) => {
      const { zoom } = useCanvasView.getState().viewport;
      const x = delta.x / zoom;
      const y = delta.y / zoom;
      rect =
        edge === undefined
          ? { x: node.x + x, y: node.y + y, width: node.width, height: node.height }
          : {
              x: node.x,
              y: node.y,
              width: edge === "bottom" ? node.width : Math.max(min.width, node.width + x),
              height: edge === "right" ? node.height : Math.max(min.height, node.height + y),
            };
      useCanvasView.setState({ dragging: { id: node.id, rect } });
    },
    (dragged) => {
      if (dragged) placeNode(node.id, rect);
      useCanvasView.setState({ dragging: null });
    },
  );
}

/** The node under an event, when it is the active one and its chat is showing. */
function isInActiveChat(target: EventTarget | null): boolean {
  const { activeId, viewport } = useCanvasView.getState();
  if (activeId === null || viewport.zoom < LIVE_ZOOM || !(target instanceof Element)) return false;
  return target.closest<HTMLElement>("[data-canvas-node]")?.dataset.canvasNode === activeId;
}

/** Wires a mounted canvas to the pointer, wheel and keyboard, and draws its viewport. */
export function attachCanvas(
  canvasId: string,
  surface: HTMLElement,
  world: HTMLElement,
  onAddAt: (screen: Point, source: ReturnType<typeof contextMenuSourceOf>) => void,
): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const localPoint = (event: Point): Point => {
    const bounds = surface.getBoundingClientRect();
    return { x: event.x - bounds.left, y: event.y - bounds.top };
  };

  surface.style.backgroundImage = "radial-gradient(circle, var(--border) 1px, transparent 1px)";
  // Written straight to the DOM, so panning renders no React.
  const draw = ({ x, y, zoom }: Viewport) => {
    world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    world.style.setProperty("--canvas-zoom", String(zoom));
    // The grid coarsens as it shrinks so its dots never turn into noise.
    let grid = GRID_PX * zoom;
    while (grid < GRID_PX / 2) grid *= 2;
    surface.style.backgroundSize = `${grid}px ${grid}px`;
    surface.style.backgroundPosition = `${x}px ${y}px`;
  };
  draw(useCanvasView.getState().viewport);
  const stopDrawing = useCanvasView.subscribe((state, previous) => {
    if (state.viewport !== previous.viewport) draw(state.viewport);
  });

  openCanvas(canvasId, { width: surface.clientWidth, height: surface.clientHeight });
  const stopResize = observeResize(surface, () =>
    setCanvasSize({ width: surface.clientWidth, height: surface.clientHeight }),
  );

  let gestureTimer: ReturnType<typeof setTimeout> | undefined;
  const holdGesture = () => {
    clearTimeout(gestureTimer);
    if (!useCanvasView.getState().gesturing) useCanvasView.setState({ gesturing: true });
    gestureTimer = setTimeout(() => useCanvasView.setState({ gesturing: false }), WHEEL_GESTURE_MS);
  };

  let wheelToChat = false;
  let lastWheelAt = -Infinity;
  surface.addEventListener(
    "wheel",
    (event) => {
      const zooming = event.ctrlKey || event.metaKey;
      if (event.timeStamp - lastWheelAt > WHEEL_GESTURE_MS) {
        wheelToChat = isInActiveChat(event.target);
      }
      lastWheelAt = event.timeStamp;
      if (!zooming && wheelToChat) return;
      event.preventDefault();
      event.stopPropagation();
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? LINE_PX
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? surface.clientHeight
            : 1;
      const { viewport } = useCanvasView.getState();
      if (zooming) {
        const delta = Math.min(50, Math.max(-50, event.deltaY * unit));
        setViewport(zoomAt(viewport, localPoint(event), viewport.zoom * Math.exp(-delta * 0.006)));
        return;
      }
      // A page the canvas slides under the pointer would otherwise take over the scroll.
      holdGesture();
      setViewport({
        ...viewport,
        x: viewport.x - event.deltaX * unit,
        y: viewport.y - event.deltaY * unit,
      });
    },
    { passive: false, capture: true, signal },
  );

  let spaceHeld = false;
  const holdSpace = (held: boolean) => {
    if (spaceHeld !== held) useCanvasView.setState({ gesturing: held });
    spaceHeld = held;
    surface.toggleAttribute("data-grab", held);
  };
  const pan = (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const start = useCanvasView.getState().viewport;
    surface.toggleAttribute("data-grabbing", true);
    trackPointer(
      event,
      (delta) => setViewport({ ...start, x: start.x + delta.x, y: start.y + delta.y }),
      () => surface.removeAttribute("data-grabbing"),
    );
  };
  const isBackground = (target: EventTarget | null) => target === surface || target === world;
  surface.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button === 1) {
        if (!isInActiveChat(event.target)) pan(event);
        return;
      }
      if (event.button !== 0) return;
      if (spaceHeld) {
        pan(event);
        return;
      }
      if (!isBackground(event.target)) return;
      activateNode(null);
      const focused = document.activeElement;
      // The pan below cancels the click's own focus change, so a button would keep the space bar.
      if (focused instanceof HTMLElement) focused.blur();
      pan(event);
    },
    { capture: true, signal },
  );
  // Linux pastes the selection on a middle click, and Windows starts autoscroll.
  for (const type of ["mousedown", "mouseup"] as const) {
    surface.addEventListener(
      type,
      (event) => {
        if (event.button === 1 && !isInActiveChat(event.target)) event.preventDefault();
      },
      { capture: true, signal },
    );
  }
  for (const type of ["dblclick", "contextmenu"] as const) {
    surface.addEventListener(
      type,
      (event) => {
        if (!isBackground(event.target)) return;
        event.preventDefault();
        onAddAt({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
      },
      { signal },
    );
  }

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.defaultPrevented || isEditableFocused(event.target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === "Space") {
        // Space still presses a focused button; it only pans when nothing else wants it.
        if (event.target instanceof Element && event.target.closest("button, a, [role]")) return;
        event.preventDefault();
        holdSpace(true);
      } else if (event.shiftKey && event.code === "Digit1") {
        event.preventDefault();
        fitAll();
      } else if (event.shiftKey && event.code === "Digit0") {
        event.preventDefault();
        resetZoom();
      }
    },
    { signal },
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.code === "Space") holdSpace(false);
    },
    { signal },
  );
  window.addEventListener("blur", () => holdSpace(false), { signal });

  // A sidebar thread drop says what was dropped, not where, so remember where the pointer is.
  let pointer: Point = { x: 0, y: 0 };
  for (const type of ["pointermove", "pointerup"] as const) {
    window.addEventListener(
      type,
      (event) => {
        pointer = { x: event.clientX, y: event.clientY };
      },
      { capture: true, passive: true, signal },
    );
  }
  surface.addEventListener(
    THREAD_CONTEXT_DROP_EVENT,
    (event) => {
      const refs = (event as CustomEvent<ReadonlyArray<ThreadContextDropRef>>).detail;
      if (refs.length === 0) return;
      const at = toWorld(localPoint(pointer), useCanvasView.getState().viewport);
      const before = new Set(readNodes().map((node) => node.id));
      const dropped = addThreads(refs, at);
      const [only] = dropped;
      // A thread already on the canvas moves to where it was dropped.
      if (only && dropped.length === 1 && before.has(only.id)) {
        placeNode(only.id, {
          ...only,
          x: at.x - only.width / 2,
          y: at.y - only.height / 2,
        });
      }
      activateNode(dropped.at(-1)?.id ?? null);
    },
    { signal },
  );

  return () => {
    listeners.abort();
    clearTimeout(gestureTimer);
    stopDrawing();
    stopResize();
    closeCanvas();
  };
}
