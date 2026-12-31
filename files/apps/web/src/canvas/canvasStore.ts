import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";

import { createMemoryStorage, resolveStorage } from "../lib/storage";
import { randomUUID } from "../lib/utils";
import {
  boundsOf,
  type Canvas,
  type CanvasBrowserNode,
  type CanvasFileTarget,
  type CanvasNode,
  type CanvasNodeContent,
  decodeCanvases,
  decodeNodes,
  findFreeSpot,
  fitViewport,
  focusViewport,
  isInProject,
  isOnScreen,
  isSameThread,
  isThreadNode,
  LIVE_ZOOM,
  NODE_GAP,
  NODE_SIZES,
  nextWarmIds,
  type Point,
  type Rect,
  revealViewport,
  settleViewport,
  type Size,
  toWorld,
  type Viewport,
} from "./canvas.logic";

interface CanvasLayoutState {
  readonly canvases: ReadonlyArray<Canvas>;
  /**
   * What was on the one canvas there was before canvases had projects. Each node moves to its
   * project's canvas once its thread, and so its project, is known.
   */
  readonly unsorted: ReadonlyArray<CanvasNode>;
  /** Where leaving the canvas goes back to. */
  readonly lastThreadHref: string | null;
}

const FIRST_VERSION_KEY = "t3code:canvas:v1";

const canvasStorage = () => {
  try {
    return resolveStorage(window.localStorage);
  } catch {
    return createMemoryStorage();
  }
};

/** The canvas saved before there were several. It is only read, so going back a version finds it. */
function readFirstVersion(): { readonly nodes?: unknown; readonly lastThreadHref?: unknown } {
  try {
    const saved: unknown = JSON.parse(String(canvasStorage().getItem(FIRST_VERSION_KEY)));
    return (saved as { readonly state?: object } | null)?.state ?? {};
  } catch {
    return {};
  }
}

const decodeHref = (value: unknown) => (typeof value === "string" ? value : null);

/** Every canvas: what is on it and where. Saved on this device, written once per gesture. */
export const useCanvasLayout = create<CanvasLayoutState>()(
  persist((): CanvasLayoutState => ({ canvases: [], unsorted: [], lastThreadHref: null }), {
    name: "t3code:canvas:v2",
    storage: createJSONStorage(canvasStorage),
    merge: (persisted, current) => {
      if (!persisted) {
        const first = readFirstVersion();
        return {
          ...current,
          unsorted: decodeNodes(first.nodes),
          lastThreadHref: decodeHref(first.lastThreadHref),
        };
      }
      const saved = persisted as Partial<CanvasLayoutState>;
      return {
        ...current,
        canvases: decodeCanvases(saved.canvases),
        unsorted: decodeNodes(saved.unsorted),
        lastThreadHref: decodeHref(saved.lastThreadHref),
      };
    },
  }),
);

interface CanvasViewState {
  /** The canvas on screen. */
  readonly canvasId: string | null;
  readonly viewport: Viewport;
  readonly size: Size;
  /** The node the user is working in: it takes the wheel, and draws above the rest. */
  readonly activeId: string | null;
  /** A node mid-drag or mid-resize, drawn here until the gesture ends. */
  readonly dragging: { readonly id: string; readonly rect: Rect } | null;
  /** The pointer is moving the canvas or something on it, so nothing on it may take the pointer. */
  readonly gesturing: boolean;
  /** Nodes whose chat is mounted, most recently on screen first. */
  readonly warmIds: ReadonlyArray<string>;
}

/** What the canvas is showing right now. Changes every frame of a gesture, so it is never saved. */
export const useCanvasView = create<CanvasViewState>(() => ({
  canvasId: null,
  viewport: { x: 0, y: 0, zoom: 1 },
  size: { width: 0, height: 0 },
  activeId: null,
  dragging: null,
  gesturing: false,
  warmIds: [],
}));

const NO_NODES: ReadonlyArray<CanvasNode> = [];
const THREAD_SIZE = NODE_SIZES.thread.initial;

const threadNode = (
  { environmentId, threadId }: ScopedThreadRef,
  { x, y }: Point,
  z: number,
): CanvasNode => ({
  ...THREAD_SIZE,
  x,
  y,
  z,
  id: scopedThreadKey({ environmentId, threadId }),
  kind: "thread",
  threadRef: { environmentId, threadId },
});

export const useCanvas = (id: string | null) =>
  useCanvasLayout((state) => state.canvases.find((canvas) => canvas.id === id));

const openCanvasState = () => {
  const { canvasId } = useCanvasView.getState();
  return useCanvasLayout.getState().canvases.find((canvas) => canvas.id === canvasId);
};

/** What is on the canvas on screen. */
export const readNodes = () => openCanvasState()?.nodes ?? NO_NODES;

function updateCanvas(id: string | null, change: Partial<Omit<Canvas, "id">>) {
  useCanvasLayout.setState(({ canvases }) => ({
    canvases: canvases.map((canvas) => (canvas.id === id ? { ...canvas, ...change } : canvas)),
  }));
}

/** `threadRef` is the thread it starts with, if any. */
export function createCanvas(
  projectRef: ScopedProjectRef,
  name: string,
  threadRef: ScopedThreadRef | null = null,
): Canvas {
  const { environmentId, projectId } = projectRef;
  const canvas: Canvas = {
    id: randomUUID(),
    name,
    projectRef: { environmentId, projectId },
    nodes: threadRef ? [threadNode(threadRef, { x: 0, y: 0 }, 1)] : [],
    viewport: null,
    openedAt: 0,
  };
  useCanvasLayout.setState(({ canvases }) => ({ canvases: [...canvases, canvas] }));
  return canvas;
}

export const renameCanvas = (id: string, name: string) => updateCanvas(id, { name });

/** Leaves its threads, and their terminals and browser tabs, as they are. */
export function deleteCanvas(id: string) {
  useCanvasLayout.setState(({ canvases }) => ({
    canvases: canvases.filter((canvas) => canvas.id !== id),
  }));
}

/** Moves a thread's unsorted nodes, all where they were, to its project's canvas. */
export function sortThreadNodes(
  threadRef: ScopedThreadRef,
  projectRef: ScopedProjectRef,
  group: Parameters<typeof isInProject>[0],
  name: string,
) {
  const { unsorted, canvases } = useCanvasLayout.getState();
  const isThreads = (node: CanvasNode) =>
    node.threadRef.environmentId === threadRef.environmentId &&
    node.threadRef.threadId === threadRef.threadId;
  const nodes = unsorted.filter(isThreads);
  if (nodes.length === 0) return;
  const canvas =
    canvases.find((entry) => isInProject(group, entry.projectRef)) ??
    createCanvas(projectRef, name);
  const present = new Set(canvas.nodes.map((node) => node.id));
  updateCanvas(canvas.id, {
    nodes: [...canvas.nodes, ...nodes.filter((node) => !present.has(node.id))],
  });
  useCanvasLayout.setState({ unsorted: unsorted.filter((node) => !isThreads(node)) });
}

/** The project of every canvas, for showing the folders of projects that only have a canvas. */
export const useCanvasProjectRefs = () =>
  useCanvasLayout(useShallow((state) => state.canvases.map((canvas) => canvas.projectRef)));

export const latestCanvas = (canvases: ReadonlyArray<Canvas>): Canvas | undefined =>
  canvases.toSorted((left, right) => right.openedAt - left.openedAt)[0];

const SETTLE_MS = 140;
let settleTimer: ReturnType<typeof setTimeout> | undefined;

function refreshWarm() {
  const { viewport, size, warmIds } = useCanvasView.getState();
  const nodes = readNodes();
  const live =
    viewport.zoom < LIVE_ZOOM
      ? []
      : nodes.filter((node) => isOnScreen(node, viewport, size)).map((node) => node.id);
  const next = nextWarmIds(warmIds, live, new Set(nodes.map((node) => node.id)));
  if (next !== warmIds) useCanvasView.setState({ warmIds: next });
}

function settle() {
  clearTimeout(settleTimer);
  const { canvasId, viewport, size } = useCanvasView.getState();
  if (size.width === 0) return;
  const settled = settleViewport(viewport, size);
  useCanvasView.setState({ viewport: settled });
  updateCanvas(canvasId, { viewport: settled });
  refreshWarm();
}

/** Moves the canvas. Chats mount and the position saves only once it comes to rest. */
export function setViewport(viewport: Viewport) {
  useCanvasView.setState({ viewport });
  clearTimeout(settleTimer);
  settleTimer = setTimeout(settle, SETTLE_MS);
}

export function setCanvasSize(size: Size) {
  useCanvasView.setState({ size });
  refreshWarm();
}

let centerOnOpenRef: ScopedThreadRef | null = null;

/** Has the canvas open centered on a thread, if it has that one. */
export function centerOnOpen(threadRef: ScopedThreadRef | null) {
  centerOnOpenRef = threadRef;
}

export function openCanvas(id: string, size: Size) {
  useCanvasView.setState({ canvasId: id });
  const canvas = openCanvasState();
  const nodes = canvas?.nodes ?? NO_NODES;
  const node = nodes.find((entry) => isThreadNode(entry, centerOnOpenRef));
  centerOnOpenRef = null;
  const bounds = boundsOf(nodes);
  const saved = canvas?.viewport ?? (bounds ? fitViewport(bounds, size) : { x: 0, y: 0, zoom: 1 });
  const viewport = node ? focusViewport(node, size, saved.zoom) : saved;
  // Before the size, so the chats around the old position never mount.
  useCanvasView.setState({ viewport });
  updateCanvas(id, { viewport, openedAt: Date.now() });
  if (node) activateNode(node.id);
  setCanvasSize(size);
}

/** Leaving the page unmounts every chat, so a return starts from the ones on screen. */
export function closeCanvas() {
  settle();
  useCanvasView.setState({
    canvasId: null,
    activeId: null,
    dragging: null,
    gesturing: false,
    warmIds: [],
  });
}

function setNodes(nodes: ReadonlyArray<CanvasNode>) {
  updateCanvas(useCanvasView.getState().canvasId, { nodes });
  refreshWarm();
}

/** The space `columns` by `rows` new threads take, gaps between them included. */
const blockSize = (columns: number, rows: number): Size => ({
  width: Math.max(0, columns * (THREAD_SIZE.width + NODE_GAP) - NODE_GAP),
  height: Math.max(0, rows * (THREAD_SIZE.height + NODE_GAP) - NODE_GAP),
});

const topZ = (nodes: ReadonlyArray<CanvasNode>) => Math.max(0, ...nodes.map((node) => node.z));

export function activateNode(id: string | null) {
  if (useCanvasView.getState().activeId !== id) useCanvasView.setState({ activeId: id });
  if (id === null) return;
  const nodes = readNodes();
  const node = nodes.find((entry) => entry.id === id);
  const top = topZ(nodes);
  if (!node || (node.z === top && nodes.filter((entry) => entry.z === top).length === 1)) return;
  setNodes(nodes.map((entry) => (entry.id === id ? { ...entry, z: top + 1 } : entry)));
}

export function removeNode(id: string) {
  if (useCanvasView.getState().activeId === id) useCanvasView.setState({ activeId: null });
  setNodes(readNodes().filter((node) => node.id !== id));
}

/** Takes nodes off whichever canvases they are on. */
export function removeNodes(ids: ReadonlySet<string>) {
  const { activeId } = useCanvasView.getState();
  if (activeId !== null && ids.has(activeId)) useCanvasView.setState({ activeId: null });
  useCanvasLayout.setState(({ canvases }) => ({
    canvases: canvases.map((canvas) =>
      canvas.nodes.some((node) => ids.has(node.id))
        ? { ...canvas, nodes: canvas.nodes.filter((node) => !ids.has(node.id)) }
        : canvas,
    ),
  }));
  refreshWarm();
}

/** Points a thread's nodes, on every canvas, at the thread it became. */
export function followThread(from: ScopedThreadRef, { environmentId, threadId }: ScopedThreadRef) {
  useCanvasLayout.setState(({ canvases }) => ({
    canvases: canvases.map((canvas) => ({
      ...canvas,
      nodes: canvas.nodes.map((node) =>
        isSameThread(node.threadRef, from)
          ? { ...node, threadRef: { environmentId, threadId } }
          : node,
      ),
    })),
  }));
}

export function placeNode(id: string, rect: Rect) {
  setNodes(
    readNodes().map((node) =>
      node.id === id
        ? {
            ...node,
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          }
        : node,
    ),
  );
}

/**
 * Puts threads on the canvas around `at`, a world point, or the middle of the screen without one.
 * Several go in rows, as one block.
 * A thread is on the canvas once. Returns the nodes for all of them, new or not.
 */
export function addThreads(
  threadRefs: ReadonlyArray<ScopedThreadRef>,
  at?: Point,
): ReadonlyArray<CanvasNode> {
  const { viewport, size } = useCanvasView.getState();
  const center = at ?? toWorld({ x: size.width / 2, y: size.height / 2 }, viewport);
  const nodes = [...readNodes()];
  const added = threadRefs.filter((ref) => !nodes.some((node) => isThreadNode(node, ref))).length;
  const columns = Math.min(added, Math.max(3, Math.ceil(Math.sqrt(added * 2))));
  const block = blockSize(columns, Math.ceil(added / Math.max(1, columns)));
  const origin = findFreeSpot(nodes, {
    ...block,
    x: Math.round(center.x - block.width / 2),
    y: Math.round(center.y - block.height / 2),
  });
  let index = 0;
  const shown = threadRefs.map((threadRef) => {
    const existing = nodes.find((node) => isThreadNode(node, threadRef));
    if (existing) return existing;
    const before = blockSize(index % columns, Math.floor(index / columns));
    index += 1;
    const node = threadNode(
      threadRef,
      {
        x: origin.x + (before.width === 0 ? 0 : before.width + NODE_GAP),
        y: origin.y + (before.height === 0 ? 0 : before.height + NODE_GAP),
      },
      topZ(nodes) + 1,
    );
    nodes.push(node);
    return node;
  });
  setNodes(nodes);
  return shown;
}

/**
 * Puts one node on the canvas and, unless `quiet`, brings it into view: beside `beside` when that is there, else
 * around `at`, a world point, or the middle of the screen without either.
 */
export function addNode(
  content: CanvasNodeContent,
  {
    beside,
    at,
    quiet = false,
    id = randomUUID(),
  }: {
    readonly beside?: CanvasNode | undefined;
    readonly at?: Point | undefined;
    readonly quiet?: boolean | undefined;
    readonly id?: string;
  } = {},
): CanvasNode {
  const { viewport, size } = useCanvasView.getState();
  const nodes = readNodes();
  const { initial } = NODE_SIZES[content.kind];
  const center = at ?? toWorld({ x: size.width / 2, y: size.height / 2 }, viewport);
  const wanted = beside
    ? { x: beside.x + beside.width + NODE_GAP, y: beside.y }
    : { x: Math.round(center.x - initial.width / 2), y: Math.round(center.y - initial.height / 2) };
  const node: CanvasNode = {
    ...content,
    ...initial,
    ...findFreeSpot(nodes, { ...initial, ...wanted }),
    id,
    z: topZ(nodes) + 1,
  };
  setNodes([...nodes, node]);
  if (!quiet) revealNode(node);
  return node;
}

export function revealNode(node: CanvasNode) {
  activateNode(node.id);
  const { viewport, size } = useCanvasView.getState();
  setViewport(revealViewport(node, viewport, size));
}

/** Points a files node at another file or folder. */
export function showFile(id: string, target: CanvasFileTarget) {
  setNodes(
    readNodes().map((node) =>
      node.id === id && node.kind === "files"
        ? { ...node, folderTrail: undefined, reveal: undefined, ...target }
        : node,
    ),
  );
}

/** Notes the page a browser node is on, or the tab that replaced the one it had. */
export function showPage(id: string, target: Partial<Pick<CanvasBrowserNode, "tabId" | "url">>) {
  setNodes(
    readNodes().map((node) =>
      node.id === id && node.kind === "browser" ? { ...node, ...target } : node,
    ),
  );
}
