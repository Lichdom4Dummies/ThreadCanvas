import type { CanvasNode } from "./canvas.logic";
import { CanvasBrowserNode } from "./CanvasBrowserNode";
import { CanvasFilesNode } from "./CanvasFilesNode";
import { CanvasTerminalNode } from "./CanvasTerminalNode";
import { CanvasThreadNode } from "./CanvasThreadNode";

export function CanvasNodeView({ node }: { readonly node: CanvasNode }) {
  switch (node.kind) {
    case "thread":
      return <CanvasThreadNode node={node} />;
    case "terminal":
      return <CanvasTerminalNode node={node} />;
    case "files":
      return <CanvasFilesNode node={node} />;
    case "browser":
      return <CanvasBrowserNode node={node} />;
  }
}
