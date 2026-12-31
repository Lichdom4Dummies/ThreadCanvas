import { createFileRoute } from "@tanstack/react-router";

import { CanvasIndexPage } from "../canvas/CanvasIndexPage";

export const Route = createFileRoute("/_chat/canvas/")({
  component: CanvasIndexPage,
});
