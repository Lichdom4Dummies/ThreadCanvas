import { createFileRoute, Navigate } from "@tanstack/react-router";

import { CanvasPage } from "../canvas/CanvasPage";
import { useCanvas } from "../canvas/canvasStore";

function CanvasRoute() {
  const canvas = useCanvas(Route.useParams().canvasId);
  // Deleted, or a link from another device.
  if (!canvas) return <Navigate to="/canvas" replace />;
  return <CanvasPage key={canvas.id} canvas={canvas} />;
}

export const Route = createFileRoute("/_chat/canvas/$canvasId")({
  component: CanvasRoute,
});
