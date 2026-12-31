import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ScopedProjectRef, type ScopedThreadRef } from "@t3tools/contracts/environment";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Point, Size {}

/** Where the world sits on screen: a world point `p` draws at `p * zoom + (x, y)`. */
export interface Viewport extends Point {
  readonly zoom: number;
}

interface CanvasNodeFrame extends Rect {
  readonly id: string;
  /** Stacking order. Kept as a number so raising a node never moves its DOM and loses its scroll. */
  readonly z: number;
}

/** A thread started here, before it is sent, is a draft: `id` is the draft's, and stays so after. */
export interface CanvasThreadNode extends CanvasNodeFrame {
  readonly kind: "thread";
  readonly threadRef: ScopedThreadRef;
}

/** A shell in its thread's checkout, or its project's folder. The server keeps it running while it is off screen. */
export interface CanvasTerminalNode extends CanvasNodeFrame {
  readonly kind: "terminal";
  readonly threadRef: ScopedThreadRef;
  readonly terminalId: string;
}

/** What a files node shows. `null` is the file tree on its own. */
export interface CanvasFileTarget {
  readonly relativePath: string | null;
  /** The way back down after moving up to a folder; see the file panel's breadcrumbs. */
  readonly folderTrail?: string | undefined;
  /** A line to scroll to once, so it is not saved. */
  readonly reveal?: { readonly line: number | null; readonly requestId: number } | undefined;
}

/** A file editor, with its file tree, in its thread's checkout or its project's folder. */
export interface CanvasFilesNode extends CanvasNodeFrame, CanvasFileTarget {
  readonly kind: "files";
  readonly threadRef: ScopedThreadRef;
}

/** A tab of its thread's browser, so the thread's agent can use it too, or of its project's. */
export interface CanvasBrowserNode extends CanvasNodeFrame {
  readonly kind: "browser";
  readonly threadRef: ScopedThreadRef;
  readonly tabId: string;
  /** The last page it showed, to open again once the tab itself is gone. */
  readonly url: string | null;
}

export type CanvasNode =
  | CanvasThreadNode
  | CanvasTerminalNode
  | CanvasFilesNode
  | CanvasBrowserNode;
export type CanvasNodeKind = CanvasNode["kind"];

type WithoutFrame<Node> = Node extends CanvasNode ? Omit<Node, keyof CanvasNodeFrame> : never;
/** A node before it has a place on the canvas. */
export type CanvasNodeContent = WithoutFrame<CanvasNode>;

export interface Canvas {
  readonly id: string;
  readonly name: string;
  readonly projectRef: ScopedProjectRef;
  readonly nodes: ReadonlyArray<CanvasNode>;
  /** The last settled viewport, or null to open on everything. */
  readonly viewport: Viewport | null;
  /** When it was last open, to pick one for a project. */
  readonly openedAt: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 1.5;
/** Below this, chat text is too small to read, so nodes show a status card instead. */
export const LIVE_ZOOM = 0.6;
/** Chats kept mounted after they leave the screen, so coming back to one is instant. */
export const WARM_NODE_LIMIT = 6;

export const NODE_SIZES: Record<CanvasNodeKind, { readonly initial: Size; readonly min: Size }> = {
  thread: { initial: { width: 560, height: 720 }, min: { width: 380, height: 320 } },
  terminal: { initial: { width: 680, height: 420 }, min: { width: 320, height: 200 } },
  files: { initial: { width: 820, height: 720 }, min: { width: 420, height: 300 } },
  browser: { initial: { width: 960, height: 720 }, min: { width: 360, height: 260 } },
};
export const NODE_GAP = 40;
const FIT_PADDING = 48;

const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export const toWorld = (point: Point, viewport: Viewport): Point => ({
  x: (point.x - viewport.x) / viewport.zoom,
  y: (point.y - viewport.y) / viewport.zoom,
});

/** Zooms while the world point under `anchor` stays under it. */
export function zoomAt(viewport: Viewport, anchor: Point, nextZoom: number): Viewport {
  const zoom = clampZoom(nextZoom);
  const world = toWorld(anchor, viewport);
  return { zoom, x: anchor.x - world.x * zoom, y: anchor.y - world.y * zoom };
}

/** Snaps an almost-100% zoom to 100% and lands on whole pixels, where text is sharpest. */
export function settleViewport(viewport: Viewport, size: Size): Viewport {
  const snapped =
    viewport.zoom !== 1 && Math.abs(viewport.zoom - 1) < 0.05
      ? zoomAt(viewport, { x: size.width / 2, y: size.height / 2 }, 1)
      : viewport;
  return { zoom: snapped.zoom, x: Math.round(snapped.x), y: Math.round(snapped.y) };
}

export function boundsOf(rects: ReadonlyArray<Rect>): Rect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x,
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) - y,
  };
}

export function fitViewport(rect: Rect, size: Size, maxZoom = 1): Viewport {
  const zoom = clampZoom(
    Math.min(
      maxZoom,
      (size.width - FIT_PADDING * 2) / rect.width,
      (size.height - FIT_PADDING * 2) / rect.height,
    ),
  );
  return {
    zoom,
    x: Math.round((size.width - rect.width * zoom) / 2 - rect.x * zoom),
    y: Math.round((size.height - rect.height * zoom) / 2 - rect.y * zoom),
  };
}

/** Shows one node at 100%, centred, or from its top when it is taller than the screen. */
export function focusViewport(rect: Rect, size: Size, zoom = 1): Viewport {
  const top = Math.max((size.height - rect.height * zoom) / 2, NODE_GAP / 2);
  return {
    zoom,
    x: Math.round((size.width - rect.width * zoom) / 2 - rect.x * zoom),
    y: Math.round(top - rect.y * zoom),
  };
}

/** Pans just far enough to show a node, or its top-left corner when it does not fit. */
export function revealViewport(rect: Rect, viewport: Viewport, size: Size): Viewport {
  const shift = (start: number, length: number, room: number) => {
    const end = start + length;
    if (start < NODE_GAP / 2 || length > room - NODE_GAP) return NODE_GAP / 2 - start;
    return end > room - NODE_GAP / 2 ? room - NODE_GAP / 2 - end : 0;
  };
  const { zoom } = viewport;
  return {
    zoom,
    x: viewport.x + shift(rect.x * zoom + viewport.x, rect.width * zoom, size.width),
    y: viewport.y + shift(rect.y * zoom + viewport.y, rect.height * zoom, size.height),
  };
}

export function isOnScreen(rect: Rect, viewport: Viewport, size: Size): boolean {
  const left = rect.x * viewport.zoom + viewport.x;
  const top = rect.y * viewport.zoom + viewport.y;
  return (
    left < size.width &&
    top < size.height &&
    left + rect.width * viewport.zoom > 0 &&
    top + rect.height * viewport.zoom > 0
  );
}

const overlaps = (a: Rect, b: Rect, gap: number) =>
  a.x < b.x + b.width + gap &&
  b.x < a.x + a.width + gap &&
  a.y < b.y + b.height + gap &&
  b.y < a.y + a.height + gap;

/** The free spot nearest `wanted`, trying the edges of the nodes already there. */
export function findFreeSpot(taken: ReadonlyArray<Rect>, wanted: Rect): Point {
  const isFree = (point: Point) =>
    !taken.some((rect) => overlaps({ ...wanted, ...point }, rect, NODE_GAP - 1));
  if (isFree(wanted)) return { x: wanted.x, y: wanted.y };
  const xs = new Set([wanted.x]);
  const ys = new Set([wanted.y]);
  for (const rect of taken) {
    xs.add(rect.x).add(rect.x + rect.width + NODE_GAP);
    xs.add(rect.x - wanted.width - NODE_GAP);
    ys.add(rect.y).add(rect.y + rect.height + NODE_GAP);
    ys.add(rect.y - wanted.height - NODE_GAP);
  }
  let best: Point | null = null;
  let bestDistance = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const distance = Math.hypot(x - wanted.x, y - wanted.y);
      if (distance < bestDistance && isFree({ x, y })) {
        best = { x, y };
        bestDistance = distance;
      }
    }
  }
  // Right of everything is always free, so `best` is only null for an empty candidate set.
  return best ?? { x: wanted.x, y: wanted.y };
}

/** Which chats to keep mounted: every one on screen, then the ones most recently there. */
export function nextWarmIds(
  current: ReadonlyArray<string>,
  live: ReadonlyArray<string>,
  existing: ReadonlySet<string>,
): ReadonlyArray<string> {
  const recent = current.filter((id) => existing.has(id) && !live.includes(id));
  const next = [...live, ...recent].slice(0, Math.max(WARM_NODE_LIMIT, live.length));
  return next.length === current.length && next.every((id, index) => id === current[index])
    ? current
    : next;
}

const isFiniteNumber = (value: unknown): value is number => Number.isFinite(value);

function decodeNode(value: unknown): CanvasNode | null {
  const node = value as
    | (Partial<
        Record<keyof CanvasTerminalNode | keyof CanvasFilesNode | keyof CanvasBrowserNode, unknown>
      > & {
        readonly threadRef?: Partial<ScopedThreadRef>;
      })
    | null;
  if (typeof node?.id !== "string") return null;
  const { id, x, y, width, height, z, threadRef } = node;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
  if (!isFiniteNumber(width) || !isFiniteNumber(height)) return null;
  if (typeof threadRef?.environmentId !== "string" || typeof threadRef.threadId !== "string") {
    return null;
  }
  const { environmentId, threadId } = threadRef;
  const placed = { id, x, y, width, height, z, threadRef: { environmentId, threadId } };
  if (node.kind === "thread") return { ...placed, kind: "thread" };
  if (node.kind === "terminal" && typeof node.terminalId === "string") {
    return { ...placed, kind: "terminal", terminalId: node.terminalId };
  }
  if (node.kind === "browser" && typeof node.tabId === "string") {
    const url = typeof node.url === "string" ? node.url : null;
    return { ...placed, kind: "browser", tabId: node.tabId, url };
  }
  if (
    node.kind === "files" &&
    (node.relativePath === null || typeof node.relativePath === "string")
  ) {
    return {
      ...placed,
      kind: "files",
      relativePath: node.relativePath,
      ...(typeof node.folderTrail === "string" ? { folderTrail: node.folderTrail } : {}),
    };
  }
  return null;
}

/** Reads saved nodes, dropping any this version cannot show. */
export function decodeNodes(value: unknown): ReadonlyArray<CanvasNode> {
  return Array.isArray(value) ? value.map(decodeNode).filter((node) => node !== null) : [];
}

function decodeViewport(value: unknown): Viewport | null {
  const viewport = value as Partial<Viewport> | null | undefined;
  return isFiniteNumber(viewport?.x) && isFiniteNumber(viewport.y) && isFiniteNumber(viewport.zoom)
    ? { x: viewport.x, y: viewport.y, zoom: clampZoom(viewport.zoom) }
    : null;
}

function decodeCanvas(value: unknown): Canvas | null {
  const canvas = value as
    | (Partial<Record<keyof Canvas, unknown>> & {
        readonly projectRef?: Partial<ScopedProjectRef>;
      })
    | null;
  if (typeof canvas?.id !== "string" || typeof canvas.name !== "string") return null;
  const { environmentId, projectId } = canvas.projectRef ?? {};
  if (typeof environmentId !== "string" || typeof projectId !== "string") return null;
  return {
    id: canvas.id,
    name: canvas.name,
    projectRef: { environmentId, projectId },
    nodes: decodeNodes(canvas.nodes),
    viewport: decodeViewport(canvas.viewport),
    openedAt: isFiniteNumber(canvas.openedAt) ? canvas.openedAt : 0,
  };
}

export function decodeCanvases(value: unknown): ReadonlyArray<Canvas> {
  return Array.isArray(value) ? value.map(decodeCanvas).filter((canvas) => canvas !== null) : [];
}

export interface ProjectGroup {
  readonly memberProjectRefs: ReadonlyArray<ScopedProjectRef>;
}

export const isSameThread = (left: ScopedThreadRef, right: ScopedThreadRef) =>
  left.environmentId === right.environmentId && left.threadId === right.threadId;

const PROJECT_OWNER_PREFIX = "project:";

/**
 * Stands in for a thread on the terminals, files and browser tabs that belong to a project itself.
 * The server files those by thread id but never asks for the thread, as with one not sent yet.
 */
export const projectOwnerRef = ({
  environmentId,
  projectId,
}: ScopedProjectRef): ScopedThreadRef => ({
  environmentId,
  threadId: ThreadId.make(`${PROJECT_OWNER_PREFIX}${projectId}`),
});

/** The project a node belongs to directly, or null when it belongs to a thread. */
export const owningProject = ({
  environmentId,
  threadId,
}: ScopedThreadRef): ScopedProjectRef | null =>
  threadId.startsWith(PROJECT_OWNER_PREFIX)
    ? { environmentId, projectId: ProjectId.make(threadId.slice(PROJECT_OWNER_PREFIX.length)) }
    : null;

/** The thread last used on a canvas, which is the one in front. */
export const frontThread = (nodes: ReadonlyArray<CanvasNode>): ScopedThreadRef | null =>
  nodes
    .filter((node) => node.kind === "thread")
    .reduce<CanvasNode | null>((front, node) => (front && front.z > node.z ? front : node), null)
    ?.threadRef ?? null;

/** Whether a node is the thread itself, not a terminal or the like of it. */
export const isThreadNode = (node: CanvasNode, threadRef: ScopedThreadRef | null) =>
  node.kind === "thread" && threadRef !== null && isSameThread(node.threadRef, threadRef);

/** A sidebar project can stand for one repository on several machines. */
export const isInProject = (group: ProjectGroup, projectRef: ScopedProjectRef) =>
  group.memberProjectRefs.some(
    (member) =>
      member.environmentId === projectRef.environmentId &&
      member.projectId === projectRef.projectId,
  );

/** The sidebar project a project is part of, or a stand-in while it is not loaded. */
export const projectGroupOf = <Group extends ProjectGroup>(
  groups: ReadonlyArray<Group>,
  projectRef: ScopedProjectRef,
): Group | ProjectGroup =>
  groups.find((group) => isInProject(group, projectRef)) ?? { memberProjectRefs: [projectRef] };

export const canvasesOf = (canvases: ReadonlyArray<Canvas>, group: ProjectGroup) =>
  canvases.filter((canvas) => isInProject(group, canvas.projectRef));

/** The project's canvas to open for a thread: one it is on if there is one, then the latest open. */
export function canvasForThread(
  canvases: ReadonlyArray<Canvas>,
  group: ProjectGroup,
  threadRef: ScopedThreadRef | null,
): Canvas | undefined {
  const latestFirst = canvasesOf(canvases, group).toSorted(
    (left, right) => right.openedAt - left.openedAt,
  );
  return (
    latestFirst.find((canvas) => canvas.nodes.some((node) => isThreadNode(node, threadRef))) ??
    latestFirst[0]
  );
}

/** The first of "Canvas", "Canvas 2", "Canvas 3" and so on that is not taken. */
export function nextCanvasName(base: string, taken: ReadonlyArray<string>): string {
  let name = base;
  for (let count = 2; taken.includes(name); count += 1) name = `${base} ${count}`;
  return name;
}

/** What is left of a rect once `cover` is taken out of it, as rects that do not overlap. */
function subtract(rect: Rect, cover: Rect): ReadonlyArray<Rect> {
  if (!overlaps(rect, cover, 0)) return [rect];
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const top = Math.max(rect.y, cover.y);
  const end = Math.min(bottom, cover.y + cover.height);
  const coverRight = cover.x + cover.width;
  return [
    { x: rect.x, y: rect.y, width: rect.width, height: top - rect.y },
    { x: rect.x, y: end, width: rect.width, height: bottom - end },
    { x: rect.x, y: top, width: cover.x - rect.x, height: end - top },
    { x: coverRight, y: top, width: right - coverRight, height: end - top },
  ].filter((piece) => piece.width > 0 && piece.height > 0);
}

/**
 * An SVG path of the parts of a rect that nothing covers, in the rect's own coordinates, or null
 * when all of it shows.
 */
export function uncoveredPath(rect: Rect, covers: ReadonlyArray<Rect>): string | null {
  if (!covers.some((cover) => overlaps(rect, cover, 0))) return null;
  return covers
    .reduce<ReadonlyArray<Rect>>(
      (pieces, cover) => pieces.flatMap((piece) => subtract(piece, cover)),
      [rect],
    )
    .map(({ x, y, width, height }) => `M${x - rect.x} ${y - rect.y}h${width}v${height}h${-width}z`)
    .join("");
}
