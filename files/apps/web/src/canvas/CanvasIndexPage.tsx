import { Navigate } from "@tanstack/react-router";
import { T } from "gt-react";
import { FrameIcon } from "lucide-react";

import { ProjectFavicon } from "../components/ProjectFavicon";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { useCanvasActions } from "./canvasNavigation";
import { latestCanvas, useCanvasLayout } from "./canvasStore";

const MAX_PROJECTS = 6;

/** The last canvas, or where to start one. */
export function CanvasIndexPage() {
  const latestId = useCanvasLayout((state) => latestCanvas(state.canvases)?.id);
  const projects = useSidebarProjectGroups().filter((group) => !group.archived);
  const { add } = useCanvasActions();
  if (latestId) return <Navigate to="/canvas/$canvasId" params={{ canvasId: latestId }} replace />;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron} className="border-b border-border">
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          <T>Canvas</T>
        </h1>
      </WorkspacePageHeader>
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FrameIcon />
          </EmptyMedia>
          <EmptyTitle>
            <T>No canvases yet</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>A canvas belongs to a project. Choose one to start.</T>
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row flex-wrap justify-center">
          {projects.slice(0, MAX_PROJECTS).map((group) => (
            <Button
              key={group.projectKey}
              size="sm"
              variant="outline"
              className="max-w-full"
              onClick={() => add(group)}
            >
              <ProjectFavicon project={group} />
              <span className="truncate">{group.displayName}</span>
            </Button>
          ))}
        </EmptyContent>
      </Empty>
    </SidebarInset>
  );
}
