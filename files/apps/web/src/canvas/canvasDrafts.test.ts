import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  DraftId,
  finalizePromotedDraftThreadByRef,
  restoreFailedDraftThread,
  useComposerDraftStore,
} from "../composerDraftStore";
import type { CanvasNode } from "./canvas.logic";
import { followDrafts, releaseDraft } from "./canvasDrafts";
import { useCanvasLayout } from "./canvasStore";

const environmentId = EnvironmentId.make("local");
const projectRef = scopeProjectRef(environmentId, ProjectId.make("app"));
const draftId = DraftId.make("draft");
const threadRef = scopeThreadRef(environmentId, ThreadId.make("thread"));
const drafts = () => useComposerDraftStore.getState();
const node: CanvasNode = {
  id: draftId,
  kind: "thread",
  threadRef,
  x: 0,
  y: 0,
  width: 500,
  height: 500,
  z: 1,
};
const nodes = () => useCanvasLayout.getState().canvases.flatMap((canvas) => canvas.nodes);
const addDraft = (id: DraftId, threadId: ThreadId) =>
  drafts().setLogicalProjectDraftThreadId("app", projectRef, id, { threadId });

describe("drafts on a canvas", () => {
  let stop: () => void;
  beforeEach(() => {
    useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
    useCanvasLayout.setState({
      canvases: [
        {
          id: "canvas",
          name: "Canvas",
          projectRef,
          viewport: null,
          openedAt: 0,
          nodes: [node, { ...node, id: "files", kind: "files", relativePath: null }],
        },
      ],
    });
    addDraft(draftId, threadRef.threadId);
    stop = followDrafts();
    // Any change to a draft on a canvas files it apart from the project's ordinary one.
    drafts().setDraftThreadContext(draftId, { envMode: "worktree" });
  });
  afterEach(() => stop());

  it("leaves the project's ordinary draft alone, and is left alone by it", () => {
    expect(drafts().getDraftSessionByLogicalProjectKey("app")).toBeNull();
    addDraft(DraftId.make("ordinary"), ThreadId.make("other"));
    expect(drafts().getDraftSessionByLogicalProjectKey("app")?.draftId).toBe("ordinary");
    // The ordinary one replaces what it was filed as, which would have dropped an empty draft.
    expect(drafts().getDraftSession(draftId)).not.toBeNull();
  });

  it("stays in its node when it is sent", () => {
    finalizePromotedDraftThreadByRef(threadRef);
    expect(drafts().getDraftSession(draftId)).toBeNull();
    expect(nodes().map(({ id, threadRef: ref }) => [id, ref])).toEqual([
      [draftId, threadRef],
      ["files", threadRef],
    ]);
  });

  it("takes the thread's other nodes along when it gets a new thread", () => {
    const retry = ThreadId.make("retry");
    restoreFailedDraftThread(draftId, drafts().getDraftSession(draftId)!, retry);
    expect(nodes().map(({ threadRef: ref }) => ref.threadId)).toEqual([retry, retry]);
  });

  it("goes from the canvas when it is discarded", () => {
    drafts().clearDraftThread(draftId);
    expect(nodes().map(({ id }) => id)).toEqual(["files"]);
  });

  it("is dropped with its node when empty and kept when it has text", () => {
    drafts().setPrompt(draftId, "Fix the login test");
    useCanvasLayout.setState({ canvases: [] });
    releaseDraft(node);
    expect(drafts().getDraftSession(draftId)).not.toBeNull();
    drafts().setPrompt(draftId, "");
    releaseDraft(node);
    expect(drafts().getDraftSession(draftId)).toBeNull();
  });
});
