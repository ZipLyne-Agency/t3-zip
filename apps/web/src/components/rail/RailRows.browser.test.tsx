import { DndContext } from "@dnd-kit/core";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { render } from "../../../test/render";
import { RailProjectRow, type RailRowActions } from "./RailRows";
import { EMPTY_RAIL_COUNTS } from "./railStatus.logic";
import { useProjectRailStore } from "./railStore";
import type { RailProject } from "./useRailModel";

const PROJECT_KEY = "github.com/acme/shop";

function member(environmentId: string, environmentLabel: string): SidebarProjectGroupMember {
  return {
    id: ProjectId.make(`shop-${environmentId}`),
    environmentId: EnvironmentId.make(environmentId),
    environmentLabel,
    physicalProjectKey: `${environmentId}:/work/shop`,
    title: "Shop",
    workspaceRoot: "/work/shop",
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
  };
}

function railProject(members: readonly SidebarProjectGroupMember[]): RailProject {
  return {
    group: {
      ...members[0]!,
      projectKey: PROJECT_KEY,
      displayName: "Shop",
      groupedProjectCount: members.length,
      environmentPresence: "mixed",
      allRemoteMembersAreDesktopLocal: false,
      allRemoteMembersAreWsl: false,
      memberProjects: members,
      memberProjectRefs: members.map((project) => ({
        environmentId: project.environmentId,
        projectId: project.id,
      })),
      remoteEnvironmentLabels: [],
      pinned: false,
      archived: false,
    },
    counts: EMPTY_RAIL_COUNTS,
    running: 0,
    summary: "",
    topStatus: null,
    openThreads: [],
    lastActiveMs: null,
    detail: "",
    age: null,
  };
}

const actions: RailRowActions = {
  openProject: vi.fn(),
  newThread: vi.fn(),
  stepProject: vi.fn(),
  setProjectFolder: vi.fn(),
  newFolder: vi.fn(),
  toggleFolder: vi.fn(),
  stepFolder: vi.fn(),
  startRename: vi.fn(),
  finishRename: vi.fn(),
  startProjectRename: vi.fn(),
  finishProjectRename: vi.fn(),
  removeFolder: vi.fn(),
  hideProject: vi.fn(),
  removeProject: vi.fn(),
  snoozeProject: vi.fn(),
  setFavorite: vi.fn(),
  setNewThreadEnvironment: (projectKey, environmentId) =>
    useProjectRailStore.getState().setNewThreadEnvironment(projectKey, environmentId),
  restoreMenuFocus: () => true,
  suppressClick: () => false,
};

const row = (members: readonly SidebarProjectGroupMember[]) => (
  <DndContext>
    <ul>
      <RailProjectRow
        project={railProject(members)}
        favorite={false}
        folderId={null}
        lastRowKey={PROJECT_KEY}
        selected={false}
        canMoveUp={false}
        canMoveDown={false}
        folders={[]}
        drop={null}
        actions={actions}
      />
    </ul>
  </DndContext>
);

const laptop = member("laptop", "Laptop");
const server = member("server", "Agent server");
const runOn = () => page.getByRole("menuitem", { name: "New Threads Run On" });
const choice = (name: string) => page.getByRole("menuitemradio", { name });
const openMenu = () => userEvent.click(page.getByRole("button", { name: "Actions for Shop" }));

it("chooses the machine a project's new threads start on, and goes back to Automatic", async () => {
  await using _screen = await render(row([laptop, server]));
  const saved = () => useProjectRailStore.getState().newThreadEnvironments;

  await openMenu();
  await userEvent.click(runOn());
  await expect.element(choice("Automatic")).toBeChecked();
  await userEvent.click(choice("Agent server"));
  expect(saved()).toEqual({ [PROJECT_KEY]: server.environmentId });

  await openMenu();
  await userEvent.click(runOn());
  await expect.element(choice("Agent server")).toBeChecked();
  await userEvent.click(choice("Automatic"));
  expect(saved()).toEqual({});
});

it("offers no choice for a project open on one machine", async () => {
  await using _screen = await render(row([laptop]));
  await openMenu();
  await expect.element(page.getByRole("menuitem", { name: "Hide Project" })).toBeVisible();
  await expect.element(runOn()).not.toBeInTheDocument();
});
