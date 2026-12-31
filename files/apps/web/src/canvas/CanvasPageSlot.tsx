import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { acquireBrowserSurface, type BrowserSurfaceLease } from "../browser/browserSurfaceStore";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { type Rect, type Size, uncoveredPath } from "./canvas.logic";
import {
  type CanvasPagePlacement,
  followCanvas,
  pageLayerStyle,
  pageStyle,
} from "./canvasBrowserLayer";
import { useCanvas, useCanvasView } from "./canvasStore";

interface PlacedPage {
  readonly size: Size;
  readonly canvas: CanvasPagePlacement;
}

const round = (value: number) => Math.round(value * 100) / 100;

const NO_RECTS: ReadonlyArray<Rect> = [];

/** The nodes in front of one, where they are right now. */
function useCovers(nodeId: string): ReadonlyArray<Rect> {
  const nodes = useCanvas(useCanvasView((state) => state.canvasId))?.nodes;
  // Subscribed to for the page's own node too: its drag moves the slot without resizing it.
  const dragging = useCanvasView((state) => state.dragging);
  const node = nodes?.find((entry) => entry.id === nodeId);
  if (!nodes || !node) return NO_RECTS;
  return nodes
    .filter((entry) => entry.z > node.z)
    .map((entry) => (entry.id === dragging?.id ? dragging.rect : entry));
}

function measure(
  element: HTMLElement,
  covers: ReadonlyArray<Rect>,
  interactive: boolean,
): PlacedPage | null {
  const surface = element.closest("[data-canvas-surface]")?.getBoundingClientRect();
  if (!surface) return null;
  const { viewport } = useCanvasView.getState();
  const rect = element.getBoundingClientRect();
  const x = round((rect.x - surface.x - viewport.x) / viewport.zoom);
  const y = round((rect.y - surface.y - viewport.y) / viewport.zoom);
  const size = { width: element.offsetWidth, height: element.offsetHeight };
  return {
    size,
    canvas: {
      surface: { x: surface.x, y: surface.y, width: surface.width, height: surface.height },
      x,
      y,
      clipPath: uncoveredPath({ x, y, ...size }, covers),
      interactive,
    },
  };
}

/** Where a desktop browser page shows in its node: `BrowserSurfaceSlot` for the canvas. */
export function CanvasPageSlot({
  nodeId,
  tabId,
  visible,
  className,
  children,
}: {
  readonly nodeId: string;
  readonly tabId: string;
  readonly visible: boolean;
  readonly className?: string | undefined;
  /** Page overlays that must paint above the page. */
  readonly children?: ReactNode;
}) {
  const covers = useCovers(nodeId);
  // Until its node is picked, a page leaves clicks and the wheel to the canvas under it.
  const interactive = useCanvasView((state) => state.activeId === nodeId && !state.gesturing);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const leaseRef = useRef<BrowserSurfaceLease | null>(null);
  const placeRef = useRef<(() => void) | null>(null);
  const [placed, setPlaced] = useState<PlacedPage | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leases the tab's web view, which lives outside this tree, and follows changes no render sees
  useLayoutEffect(() => {
    const element = elementRef.current;
    const surface = element?.closest("[data-canvas-surface]");
    if (!element || !surface) return;
    leaseRef.current = acquireBrowserSurface(tabId);
    const place = () => placeRef.current?.();
    const stopObserving = observeResize(
      // The sidebar moves the canvas while it opens and closes.
      [element, surface, ...document.querySelectorAll('[data-slot="sidebar-gap"]')],
      place,
    );
    window.addEventListener("resize", place);
    return () => {
      stopObserving();
      window.removeEventListener("resize", place);
      leaseRef.current?.release();
      leaseRef.current = null;
    };
  }, [tabId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the web view to where this render put its node
  useLayoutEffect(() => {
    const place = () => {
      const element = elementRef.current;
      const next = element && measure(element, covers, interactive);
      if (!next) return;
      // The same object while nothing moved, so the web view has nothing to redraw.
      const now = JSON.stringify(next) === JSON.stringify(placed) && placed ? placed : next;
      if (now !== placed) setPlaced(now);
      const present = () =>
        leaseRef.current?.present(
          { x: 0, y: 0, ...now.size },
          visible && now.size.width > 0 && now.size.height > 0,
          0,
          0,
          now.canvas,
        );
      if (present() || !visible) return;
      // Something else showed the tab since.
      leaseRef.current?.release();
      leaseRef.current = acquireBrowserSurface(tabId);
      present();
    };
    placeRef.current = place;
    place();
  }, [covers, interactive, placed, tabId, visible]);

  return (
    <>
      <div ref={elementRef} className={className} data-browser-surface-slot={tabId} />
      {placed && visible && children
        ? createPortal(
            <div
              ref={followCanvas}
              className="fixed"
              style={pageLayerStyle(placed.canvas)}
              data-browser-surface-overlay={tabId}
            >
              <div
                className={cn(interactive && "*:pointer-events-auto")}
                style={{ ...pageStyle(placed.canvas), ...placed.size, pointerEvents: "none" }}
              >
                {children}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
