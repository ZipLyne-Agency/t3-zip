import { railProjectKeysForMembers } from "@t3tools/client-runtime/state/project-rail";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { setRailFolderCollapsed } from "./railLayout.logic";
import { bringBackRailProject, selectSharedProjectRail, useProjectRailStore } from "./railStore";

describe("useProjectRailStore", () => {
  it("shows No Project at the bottom until the user moves it", () => {
    expect(useProjectRailStore.getState().noProjectPosition).toBe("bottom");
    useProjectRailStore.getState().setNoProjectPosition("top");
    expect(useProjectRailStore.getState().noProjectPosition).toBe("top");
  });

  it("places projects it has never seen at the end, then keeps the user's order", () => {
    const { updateLayout } = useProjectRailStore.getState();
    updateLayout(["a", "b"], (layout) => layout);
    expect(useProjectRailStore.getState().layout.top).toEqual(["p:a", "p:b"]);
    updateLayout(["a", "b", "c"], (layout) => ({ ...layout, top: [...layout.top].reverse() }));
    expect(useProjectRailStore.getState().layout.top).toEqual(["p:c", "p:b", "p:a"]);
  });

  it("opens the folder holding a project before a jump into it", () => {
    useProjectRailStore.getState().replaceLayout({
      top: ["f:work"],
      folders: { work: { name: "Work", collapsed: true, projects: ["a"] } },
    });
    useProjectRailStore.getState().revealProject("a");
    expect(useProjectRailStore.getState().layout.folders.work?.collapsed).toBe(false);
  });

  it("hides a project without moving it, and shows it again in the same folder", () => {
    const store = useProjectRailStore.getState();
    store.replaceLayout({
      top: ["f:work", "p:b"],
      folders: { work: { name: "Work", collapsed: false, projects: ["a", "c"] } },
    });
    const layout = useProjectRailStore.getState().layout;
    store.hideProject("a");
    expect(useProjectRailStore.getState().hiddenProjects).toEqual(["a"]);
    expect(useProjectRailStore.getState().layout).toBe(layout);
    store.showProject("a");
    expect(useProjectRailStore.getState().hiddenProjects).toEqual([]);
    expect(useProjectRailStore.getState().layout.folders.work?.projects).toEqual(["a", "c"]);
  });

  it("keeps favorites apart from the layout and from hidden projects", () => {
    const store = useProjectRailStore.getState();
    const layout = useProjectRailStore.getState().layout;
    store.setProjectFavorite("b", true);
    store.setProjectFavorite("b", true);
    expect(useProjectRailStore.getState().favoriteProjects).toEqual(["b"]);
    expect(useProjectRailStore.getState().layout).toBe(layout);
    expect(useProjectRailStore.getState().hiddenProjects).not.toContain("b");
    store.setProjectFavorite("b", false);
    expect(useProjectRailStore.getState().favoriteProjects).toEqual([]);
  });

  it("sends the A to Z choice to the server and keeps the user's own order under it", () => {
    const layout = { top: ["p:b", "p:a"], folders: {} };
    useProjectRailStore.getState().replaceLayout(layout);
    useProjectRailStore.setState({ sharedPendingSince: null });
    useProjectRailStore.getState().setSort("name");
    const state = useProjectRailStore.getState();
    expect(state.sharedPendingSince).not.toBeNull();
    expect(selectSharedProjectRail(state)).toMatchObject({ sort: "name", layout });
  });

  it("sends the machine chosen for a project's new threads to the server, and its removal", () => {
    const server = EnvironmentId.make("agent-server");
    const { setNewThreadEnvironment } = useProjectRailStore.getState();
    useProjectRailStore.setState({ sharedPendingSince: null });
    setNewThreadEnvironment("a", server);
    let state = useProjectRailStore.getState();
    expect(state.sharedPendingSince).not.toBeNull();
    expect(selectSharedProjectRail(state).newThreadEnvironments).toEqual({ a: server });
    setNewThreadEnvironment("a", null);
    state = useProjectRailStore.getState();
    expect(selectSharedProjectRail(state).newThreadEnvironments).toEqual({});
  });

  it("starts on All and remembers the chosen filter", () => {
    expect(useProjectRailStore.getState().filter).toBe("all");
    useProjectRailStore.getState().setFilter("working");
    expect(useProjectRailStore.getState().filter).toBe("working");
  });

  it("keeps the folders of a rail saved before the machine choice, with none chosen", () => {
    const merge = useProjectRailStore.persist.getOptions().merge!;
    const layout = { top: ["project:a"], folders: {} };
    const merged = merge(
      { layout, noProjectPosition: "top", lastThreadByProject: {} },
      useProjectRailStore.getInitialState(),
    );
    expect(merged.layout).toEqual(layout);
    expect(merged.newThreadEnvironments).toEqual({});
  });

  it("loads the old Favorites filter as All with Favorites Only on", () => {
    const merge = useProjectRailStore.persist.getOptions().merge!;
    const merged = merge(
      {
        layout: { top: [], folders: {} },
        noProjectPosition: "top",
        lastThreadByProject: {},
        filter: "favorites",
      },
      useProjectRailStore.getState(),
    );
    expect(merged.filter).toBe("all");
    expect(merged.favoritesOnly).toBe(true);
  });

  it("loads the one-project Working and Done tab as Working, since the rail lists every project", () => {
    const merge = useProjectRailStore.persist.getOptions().merge!;
    const merged = merge(
      {
        layout: { top: [], folders: {} },
        noProjectPosition: "top",
        lastThreadByProject: {},
        filter: "workingDone",
      },
      useProjectRailStore.getState(),
    );
    expect(merged.filter).toBe("working");
  });

  it("keeps folders, hidden projects and favorites when one saved value is unreadable", () => {
    const merge = useProjectRailStore.persist.getOptions().merge!;
    const layout = {
      top: ["f:folder-1"],
      folders: { "folder-1": { name: "Work", collapsed: false, projects: ["env:a"] } },
    };
    const merged = merge(
      {
        layout,
        noProjectPosition: "top",
        lastThreadByProject: {},
        hiddenProjects: ["env:b"],
        favoriteProjects: ["env:a"],
        // From a newer build; this build has no such filter.
        filter: "starred",
        threadColumnScope: { scope: 42 },
      },
      // What the store holds before loading: the unreadable values keep these.
      { ...useProjectRailStore.getState(), filter: "all", threadColumnScope: null },
    );
    expect(merged.layout).toEqual(layout);
    expect(merged.noProjectPosition).toBe("top");
    expect(merged.hiddenProjects).toEqual(["env:b"]);
    expect(merged.favoriteProjects).toEqual(["env:a"]);
    expect(merged.filter).toBe("all");
    expect(merged.threadColumnScope).toBeNull();
  });

  it("falls back to the defaults when the saved state is not an object", () => {
    const merge = useProjectRailStore.persist.getOptions().merge!;
    const current = useProjectRailStore.getState();
    expect(merge("corrupt", current).layout).toEqual(current.layout);
  });

  it("marks a change to the shared fields for sending, but not folding a folder", () => {
    const store = useProjectRailStore.getState();
    store.replaceLayout({
      top: ["f:work"],
      folders: { work: { name: "Work", collapsed: false, projects: ["a"] } },
    });
    store.confirmSharedRail("2026-11-22T10:00:00.000Z");
    useProjectRailStore.getState().revealProject("a");
    useProjectRailStore
      .getState()
      .updateLayout(["a"], (layout) => setRailFolderCollapsed(layout, "work", true));
    expect(useProjectRailStore.getState().sharedPendingSince).toBeNull();
    useProjectRailStore.getState().setFilter("waiting");
    expect(useProjectRailStore.getState().sharedPendingSince).toBeNull();
    useProjectRailStore.getState().hideProject("a");
    expect(useProjectRailStore.getState().sharedPendingSince).not.toBeNull();
  });

  it("takes the server's rail without marking it for sending, keeping this device's folding", () => {
    const store = useProjectRailStore.getState();
    store.replaceLayout({
      top: ["f:work"],
      folders: { work: { name: "Work", collapsed: true, projects: ["a"] } },
    });
    store.adoptSharedRail({
      layout: {
        top: ["f:work", "f:home"],
        folders: {
          work: { name: "Work", projects: ["a", "b"] },
          home: { name: "Home", projects: ["c"] },
        },
      },
      favoriteProjects: ["c"],
      hiddenProjects: [],
      snoozedProjects: { b: "2026-11-23T00:00:00.000Z" },
      updatedAt: "2026-11-22T10:00:00.000Z",
    });
    const state = useProjectRailStore.getState();
    expect(state.sharedPendingSince).toBeNull();
    expect(state.sharedBaseUpdatedAt).toBe("2026-11-22T10:00:00.000Z");
    expect(state.layout.folders.work).toEqual({
      name: "Work",
      collapsed: true,
      projects: ["a", "b"],
    });
    expect(state.layout.folders.home?.collapsed).toBe(false);
    expect(state.favoriteProjects).toEqual(["c"]);
    expect(state.snoozedProjects).toEqual({ b: "2026-11-23T00:00:00.000Z" });
  });

  it("treats a rail saved before syncing as an edit, so it seeds the server", () => {
    const merge = useProjectRailStore.persist.getOptions().merge!;
    const current = {
      ...useProjectRailStore.getState(),
      favoriteProjects: [],
      hiddenProjects: [],
      snoozedProjects: {},
    };
    const saved = {
      layout: { top: ["p:a"], folders: {} },
      noProjectPosition: "top",
      lastThreadByProject: {},
    };
    expect(merge(saved, current).sharedPendingSince).not.toBeNull();
    expect(
      merge({ ...saved, layout: { top: [], folders: {} } }, current).sharedPendingSince,
    ).toBeNull();
    expect(merge({ ...saved, sharedPendingSince: null }, current).sharedPendingSince).toBeNull();
  });

  it("stamps an edit after a server value from a clock running ahead", () => {
    const store = useProjectRailStore.getState();
    store.adoptSharedRail({
      layout: { top: ["p:a"], folders: {} },
      favoriteProjects: [],
      hiddenProjects: [],
      snoozedProjects: {},
      updatedAt: "2099-01-01T00:00:00.000Z",
    });
    useProjectRailStore.getState().setProjectFavorite("a", true);
    expect(useProjectRailStore.getState().sharedPendingSince).toBe("2099-01-01T00:00:00.001Z");
  });
  describe("bringBackRailProject", () => {
    const adoptRail = (rail: {
      hiddenProjects: string[];
      snoozedProjects: Record<string, string>;
    }) =>
      useProjectRailStore.getState().adoptSharedRail({
        layout: { top: ["f:work", "p:b"], folders: { work: { name: "Work", projects: ["a"] } } },
        favoriteProjects: [],
        ...rail,
        updatedAt: "2026-01-01T00:00:00.000Z",
      });

    it("shows a hidden project in its old place, opens its folder and marks the rail to sync", () => {
      adoptRail({ hiddenProjects: ["a"], snoozedProjects: {} });
      useProjectRailStore.getState().updateLayout(["a", "b"], (layout) => ({
        ...layout,
        folders: { work: { name: "Work", collapsed: true, projects: ["a"] } },
      }));
      expect(useProjectRailStore.getState().sharedPendingSince).toBeNull();
      expect(bringBackRailProject("a")).toBe(true);
      const state = useProjectRailStore.getState();
      expect(state.hiddenProjects).toEqual([]);
      expect(state.layout.folders.work).toEqual({
        name: "Work",
        collapsed: false,
        projects: ["a"],
      });
      expect(state.layout.top).toEqual(["f:work", "p:b"]);
      expect(state.sharedPendingSince).not.toBeNull();
    });

    it("wakes a snoozed project", () => {
      adoptRail({ hiddenProjects: [], snoozedProjects: { b: "2099-01-01T00:00:00.000Z" } });
      expect(bringBackRailProject("b")).toBe(true);
      expect(useProjectRailStore.getState().snoozedProjects).toEqual({});
      expect(useProjectRailStore.getState().sharedPendingSince).not.toBeNull();
    });

    it("leaves a project already in the rail alone", () => {
      adoptRail({ hiddenProjects: [], snoozedProjects: {} });
      const before = useProjectRailStore.getState();
      expect(bringBackRailProject("b")).toBe(false);
      expect(useProjectRailStore.getState()).toBe(before);
    });

    it("brings back the project a message was sent in, hidden or snoozed", () => {
      adoptRail({ hiddenProjects: ["a"], snoozedProjects: { b: "2099-01-01T00:00:00.000Z" } });
      const store = useProjectRailStore.getState();
      store.noteSentInProject("env:a");
      store.noteSentInProject("env:b");
      // As the rail applies a send: each sent-in member project to its rail project, brought back.
      const groups = ["a", "b", "c"].map((key) => ({
        projectKey: key,
        memberProjectRefs: [{ environmentId: "env", projectId: key }],
      }));
      const sent = useProjectRailStore.getState().sentInProjects;
      expect(railProjectKeysForMembers(groups, sent)).toEqual(["a", "b"]);
      for (const projectKey of railProjectKeysForMembers(groups, sent)) {
        bringBackRailProject(projectKey);
      }
      store.clearSentInProjects();
      const state = useProjectRailStore.getState();
      expect(state.hiddenProjects).toEqual([]);
      expect(state.snoozedProjects).toEqual({});
      expect(state.sentInProjects).toEqual([]);
    });
  });
});
