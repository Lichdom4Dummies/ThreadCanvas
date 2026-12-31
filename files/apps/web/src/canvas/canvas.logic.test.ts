import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  type Canvas,
  canvasForThread,
  decodeCanvases,
  decodeNodes,
  findFreeSpot,
  fitViewport,
  focusViewport,
  frontThread,
  isOnScreen,
  MAX_ZOOM,
  MIN_ZOOM,
  nextCanvasName,
  nextWarmIds,
  owningProject,
  projectOwnerRef,
  revealViewport,
  settleViewport,
  toWorld,
  uncoveredPath,
  WARM_NODE_LIMIT,
  zoomAt,
} from "./canvas.logic";

const screen = { width: 1200, height: 800 };

describe("viewport", () => {
  it("centers a node at the zoom it is given", () => {
    const rect = { x: 400, y: 200, width: 500, height: 600 };
    const size = { width: 1200, height: 800 };
    for (const zoom of [0.5, 1]) {
      const viewport = focusViewport(rect, size, zoom);
      expect(viewport.zoom).toBe(zoom);
      expect(toWorld({ x: 600, y: 400 }, viewport)).toEqual({ x: 650, y: 500 });
    }
  });

  it("keeps the point under the cursor still while zooming, even at the limits", () => {
    const start = { x: 37, y: -120, zoom: 0.8 };
    const cursor = { x: 500, y: 300 };
    const under = toWorld(cursor, start);
    for (const zoom of [0.0001, 0.45, 1, 99]) {
      const next = zoomAt(start, cursor, zoom);
      expect(next.zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
      expect(next.zoom).toBeLessThanOrEqual(MAX_ZOOM);
      expect(toWorld(cursor, next).x).toBeCloseTo(under.x);
      expect(toWorld(cursor, next).y).toBeCloseTo(under.y);
    }
  });

  it("settles a nearly 100% zoom on 100% and leaves others alone", () => {
    expect(settleViewport({ x: 0.4, y: 9.6, zoom: 1.03 }, screen).zoom).toBe(1);
    expect(settleViewport({ x: 0.4, y: 9.6, zoom: 0.8 }, screen)).toEqual({
      x: 0,
      y: 10,
      zoom: 0.8,
    });
  });

  it("fits everything on screen", () => {
    const rect = { x: -900, y: 4000, width: 5000, height: 1000 };
    const viewport = fitViewport(rect, screen);
    const corner = { x: rect.x + rect.width, y: rect.y + rect.height };
    expect(rect.x * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(0);
    expect(corner.x * viewport.zoom + viewport.x).toBeLessThanOrEqual(screen.width);
    expect(isOnScreen(rect, viewport, screen)).toBe(true);
  });

  it("pans to a node only as far as it needs to, keeping the zoom", () => {
    const viewport = { x: 0, y: 0, zoom: 0.5 };
    const size = { width: 600, height: 400 };
    const shown = { x: 100, y: 100, ...size };
    expect(revealViewport(shown, viewport, screen)).toEqual(viewport);

    const right = { x: 3000, y: 100, ...size };
    const next = revealViewport(right, viewport, screen);
    expect(next).toMatchObject({ y: 0, zoom: 0.5 });
    expect((right.x + right.width) * next.zoom + next.x).toBeLessThan(screen.width);

    // Too big to fit: its top-left corner is what shows.
    const huge = { x: -500, y: -500, width: 9000, height: 9000 };
    const corner = revealViewport(huge, viewport, screen);
    expect(huge.x * corner.zoom + corner.x).toBeGreaterThan(0);
    expect(huge.x * corner.zoom + corner.x).toBeLessThan(100);
  });
});

describe("nodes", () => {
  it("places a node without covering any other", () => {
    const size = { width: 560, height: 720 };
    const taken = [
      { x: 0, y: 0, ...size },
      { x: 600, y: 0, ...size },
      { x: 0, y: 760, ...size },
    ];
    const spot = { ...size, ...findFreeSpot(taken, { x: 100, y: 100, ...size }) };
    for (const rect of taken) {
      const apart =
        spot.x >= rect.x + rect.width ||
        rect.x >= spot.x + spot.width ||
        spot.y >= rect.y + rect.height ||
        rect.y >= spot.y + spot.height;
      expect(apart).toBe(true);
    }
  });

  it("keeps recent chats mounted up to the limit, but never drops one on screen", () => {
    const ids = Array.from({ length: WARM_NODE_LIMIT + 3 }, (_, index) => `n${index}`);
    const existing = new Set(ids);
    expect(nextWarmIds(["a", "n1"], ["n0"], existing)).toEqual(["n0", "n1"]);
    expect(nextWarmIds([], ids, existing)).toEqual(ids);
    expect(nextWarmIds(ids, ["n8"], existing)).toHaveLength(WARM_NODE_LIMIT);
  });

  it("drops saved nodes it cannot show", () => {
    const node = {
      id: "a",
      kind: "thread",
      threadRef: { environmentId: EnvironmentId.make("e"), threadId: ThreadId.make("t") },
      x: 0,
      y: 0,
      width: 560,
      height: 720,
      z: 1,
    };
    expect(decodeNodes([node, { ...node, kind: "hologram" }, { ...node, x: null }, null])).toEqual([
      node,
    ]);
    expect(decodeNodes("nonsense")).toEqual([]);
  });

  it("restores terminals and files, but not a one-time scroll to a line", () => {
    const frame = { id: "a", x: 0, y: 0, width: 560, height: 720, z: 1 };
    const threadRef = { environmentId: EnvironmentId.make("e"), threadId: ThreadId.make("t") };
    const terminal = { ...frame, kind: "terminal", threadRef, terminalId: "term-1" };
    const tree = { ...frame, kind: "files", threadRef, relativePath: null };
    const file = { ...tree, relativePath: "src/a.ts", folderTrail: "src/a.ts" };
    expect(decodeNodes([terminal, tree, { ...file, reveal: { line: 4, requestId: 1 } }])).toEqual([
      terminal,
      tree,
      file,
    ]);
    expect(
      decodeNodes([
        { ...terminal, terminalId: undefined },
        { ...tree, relativePath: 3 },
      ]),
    ).toEqual([]);
  });
});

describe("a project's own nodes", () => {
  const environmentId = EnvironmentId.make("e");
  const thread = (id: string, z: number) => ({
    id,
    kind: "thread" as const,
    threadRef: { environmentId, threadId: ThreadId.make(id) },
    x: 0,
    y: 0,
    width: 560,
    height: 720,
    z,
  });

  it("keeps the project through a save, and is never taken for a thread's", () => {
    const projectRef = { environmentId, projectId: ProjectId.make("app:web") };
    const terminal = {
      ...thread("a", 1),
      kind: "terminal",
      threadRef: projectOwnerRef(projectRef),
      terminalId: "term-1",
    };
    const [saved] = decodeNodes(JSON.parse(JSON.stringify([terminal])));
    expect(saved && owningProject(saved.threadRef)).toEqual(projectRef);
    expect(owningProject(thread("a", 1).threadRef)).toBeNull();
  });

  it("sends to the thread last used, ignoring nodes that have no chat", () => {
    const files = { ...thread("f", 9), kind: "files" as const, relativePath: null };
    expect(frontThread([files])).toBeNull();
    expect(frontThread([thread("a", 1), thread("b", 5), files, thread("c", 3)])?.threadId).toBe(
      "b",
    );
  });
});

describe("canvases", () => {
  const environmentId = EnvironmentId.make("local");
  const refOf = (id: string) => ({ environmentId, projectId: ProjectId.make(id) });
  const threadOf = (id: string) => ({ environmentId, threadId: ThreadId.make(id) });
  const canvas = (
    id: string,
    project: string,
    openedAt: number,
    threads: string[] = [],
  ): Canvas => ({
    id,
    name: id,
    projectRef: refOf(project),
    viewport: null,
    openedAt,
    nodes: threads.map((thread) => ({
      id: thread,
      kind: "thread",
      threadRef: threadOf(thread),
      x: 0,
      y: 0,
      width: 500,
      height: 500,
      z: 1,
    })),
  });

  it("opens a thread's project on the canvas it is on, else the last one open", () => {
    const group = { memberProjectRefs: [refOf("app"), refOf("app-on-server")] };
    const canvases = [
      canvas("old", "app", 1, ["t1"]),
      canvas("recent", "app-on-server", 3),
      canvas("other", "site", 9, ["t2"]),
    ];
    expect(canvasForThread(canvases, group, threadOf("t1"))?.id).toBe("old");
    expect(canvasForThread(canvases, group, threadOf("t2"))?.id).toBe("recent");
    expect(canvasForThread(canvases, group, null)?.id).toBe("recent");
    expect(
      canvasForThread(canvases, { memberProjectRefs: [refOf("new")] }, threadOf("t1")),
    ).toBeUndefined();
  });

  it("reads back what it saved and drops what it cannot place in a project", () => {
    const saved = canvas("one", "app", 5, ["t1"]);
    const browser = { ...saved.nodes[0]!, id: "b", kind: "browser", tabId: "tab", url: null };
    const withBrowser = { ...saved, nodes: [...saved.nodes, browser] };
    expect(decodeCanvases(JSON.parse(JSON.stringify([withBrowser])))).toEqual([withBrowser]);
    expect(decodeCanvases([{ ...saved, projectRef: null }, null, 3])).toEqual([]);
    expect(decodeCanvases([{ ...saved, viewport: "bad", nodes: "bad" }])).toEqual([
      { ...saved, nodes: [] },
    ]);
    expect(decodeCanvases(undefined)).toEqual([]);
  });

  it("numbers names that are taken", () => {
    expect(nextCanvasName("Canvas", [])).toBe("Canvas");
    expect(nextCanvasName("Canvas", ["Canvas", "Canvas 3"])).toBe("Canvas 2");
    expect(nextCanvasName("Canvas", ["Canvas", "Canvas 2"])).toBe("Canvas 3");
  });
});

describe("uncoveredPath", () => {
  const page = { x: 100, y: 50, width: 200, height: 100 };
  const isInside = (path: string, x: number, y: number) =>
    [...path.matchAll(/M(\S+) (\S+)h(\S+)v(\S+)h/g)].some((match) => {
      const [left = 0, top = 0, width = 0, height = 0] = match.slice(1).map(Number);
      return x > left && x < left + width && y > top && y < top + height;
    });

  it("needs no path while nothing is in front, touching edges included", () => {
    expect(uncoveredPath(page, [])).toBeNull();
    expect(uncoveredPath(page, [{ x: 300, y: 50, width: 50, height: 50 }])).toBeNull();
  });

  it("cuts out nodes that overlap the page and each other", () => {
    const path = uncoveredPath(page, [
      { x: 150, y: 0, width: 50, height: 100 },
      { x: 180, y: 80, width: 60, height: 40 },
    ])!;
    expect(isInside(path, 25, 25)).toBe(true);
    expect(isInside(path, 75, 25)).toBe(false);
    expect(isInside(path, 90, 40)).toBe(false);
    expect(isInside(path, 120, 60)).toBe(false);
    expect(isInside(path, 75, 75)).toBe(true);
    expect(isInside(path, 180, 90)).toBe(true);
  });

  it("is empty for a page fully behind a node", () => {
    expect(uncoveredPath(page, [{ x: 0, y: 0, width: 900, height: 900 }])).toBe("");
  });
});
