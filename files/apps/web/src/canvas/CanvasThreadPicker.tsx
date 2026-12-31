import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
} from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { filterSearchableThreads } from "@t3tools/client-runtime/state/thread-search";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  FolderTreeIcon,
  GlobeIcon,
  MessageSquareIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { useState } from "react";

import { ProjectFavicon } from "../components/ProjectFavicon";
import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "../components/ui/command";
import { PickerRowContent } from "../components/ui/picker-row-content";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { usePaletteThreadShells, useProjects } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { useThreadSearch } from "../state/queries";
import { textDirection } from "../textDirection";
import { type CanvasNodeKind, isInProject, isThreadNode, type ProjectGroup } from "./canvas.logic";
import { useCanvas, useCanvasView } from "./canvasStore";

const MAX_RESULTS = 50;
export const KIND_ICONS = {
  thread: MessageSquareIcon,
  terminal: SquareTerminalIcon,
  files: FolderTreeIcon,
  browser: GlobeIcon,
} satisfies Record<CanvasNodeKind, unknown>;

const threadKeyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id });

/** Threads a person started, newest first; subagents and side chats stay with their parents. */
export function usePickableThreads(): ReadonlyArray<EnvironmentThreadShell> {
  return filterSearchableThreads(usePaletteThreadShells()).toSorted((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
}

/**
 * Picks what to add when it is not something new for the canvas's own project: a thread there is,
 * or a terminal and the like for a thread or for another project. The canvas's own come first.
 */
export function CanvasThreadPicker({
  group,
  projectRef,
  canUseBrowser,
  onSelectThread,
  onSelectProject,
}: {
  readonly group: ProjectGroup;
  /** The canvas's project, which `group` may have on other machines too. */
  readonly projectRef: ScopedProjectRef;
  readonly canUseBrowser: boolean;
  readonly onSelectThread: (thread: EnvironmentThreadShell, kind: CanvasNodeKind) => void;
  readonly onSelectProject: (projectRef: ScopedProjectRef, kind: CanvasNodeKind) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<CanvasNodeKind>("thread");
  const Icon = KIND_ICONS[kind];
  const environmentIds = useConnectedEnvironmentIds();
  // Brings older settled threads that match into the list.
  const search = useThreadSearch(environmentIds, query, { titlesOnly: true });
  const projects = new Map(
    useProjects().map((project) => [
      scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
      project.title,
    ]),
  );
  const canvas = useCanvas(useCanvasView((state) => state.canvasId));
  const isOnCanvas = ({ environmentId, id }: EnvironmentThreadShell) =>
    canvas?.nodes.some((node) => isThreadNode(node, { environmentId, threadId: id })) === true;
  const projectOf = (thread: EnvironmentThreadShell) =>
    projects.get(scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId))) ?? "";
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  const isMatch = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const ownFirst = <Entry,>(entries: ReadonlyArray<Entry>, isOwn: (entry: Entry) => boolean) => [
    ...entries.filter(isOwn),
    ...entries.filter((entry) => !isOwn(entry)),
  ];
  const threads = ownFirst(
    usePickableThreads().filter((thread) => isMatch(`${thread.title} ${projectOf(thread)}`)),
    (thread) => isInProject(group, scopeProjectRef(thread.environmentId, thread.projectId)),
  ).slice(0, MAX_RESULTS);
  const isCanvasProject = (entry: ProjectGroup) => isInProject(entry, projectRef);
  const matchingProjects = ownFirst(
    useSidebarProjectGroups().filter((project) => isMatch(project.displayName)),
    isCanvasProject,
  );
  const threadGroup =
    threads.length > 0 ? (
      <CommandGroup key="threads">
        <CommandGroupLabel>
          <T>Threads</T>
        </CommandGroupLabel>
        {threads.map((thread) => {
          const key = threadKeyOf(thread);
          const title = thread.title || gt`Untitled thread`;
          return (
            <CommandItem key={key} value={key} onClick={() => onSelectThread(thread, kind)}>
              <PickerRowContent
                icon={<Icon aria-hidden className="size-4 shrink-0" />}
                title={
                  <span className="truncate" dir={textDirection(title)}>
                    {title}
                  </span>
                }
                description={
                  <span className="truncate text-xs text-muted-foreground">
                    {projectOf(thread)}
                  </span>
                }
              />
              {kind === "thread" && isOnCanvas(thread) ? (
                <CheckIcon aria-label={gt`On the canvas`} className="size-3.5" />
              ) : null}
            </CommandItem>
          );
        })}
      </CommandGroup>
    ) : null;
  const projectGroup =
    matchingProjects.length > 0 ? (
      <CommandGroup key="projects">
        <CommandGroupLabel>
          {kind === "thread" ? <T>New thread in a project</T> : <T>Projects</T>}
        </CommandGroupLabel>
        {matchingProjects.map((project) => (
          <CommandItem
            key={project.projectKey}
            value={`project:${project.projectKey}`}
            onClick={() =>
              onSelectProject(
                isCanvasProject(project)
                  ? projectRef
                  : scopeProjectRef(project.environmentId, project.id),
                kind,
              )
            }
          >
            <PickerRowContent
              icon={<ProjectFavicon project={project} />}
              title={
                <span className="truncate" dir={textDirection(project.displayName)}>
                  {project.displayName}
                </span>
              }
            />
          </CommandItem>
        ))}
      </CommandGroup>
    ) : null;
  return (
    <Command
      mode="none"
      value={query}
      onValueChange={setQuery}
      aria-label={gt`Add from a thread or project`}
    >
      <ToggleGroup
        aria-label={gt`What to add`}
        className="mx-3 mt-3"
        value={[kind]}
        onValueChange={([next]) => {
          if (next !== undefined && next in KIND_ICONS) setKind(next as CanvasNodeKind);
        }}
      >
        <Toggle value="thread">
          <T>Thread</T>
        </Toggle>
        <Toggle value="terminal">
          <T>Terminal</T>
        </Toggle>
        <Toggle value="files">
          <T>Files</T>
        </Toggle>
        {canUseBrowser ? (
          <Toggle value="browser">
            <T>Browser</T>
          </Toggle>
        ) : null}
      </ToggleGroup>
      <CommandInput placeholder={gt`Search threads and projects...`} />
      <CommandList className="max-h-80 overflow-y-auto">
        {threadGroup === null && projectGroup === null ? (
          <div role="status" className="px-3 py-6 text-center text-sm text-muted-foreground">
            {search.isPending ? <T>Searching…</T> : <T>No threads or projects found.</T>}
          </div>
        ) : kind === "thread" ? (
          [threadGroup, projectGroup]
        ) : (
          [projectGroup, threadGroup]
        )}
      </CommandList>
    </Command>
  );
}
