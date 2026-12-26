import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  answerLiveRpc,
  answerRpc,
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  PROJECT_ID,
  removeFakeProject,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { useProjectRailStore } from "./railStore";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

// The app keeps its scheduled-task subscription across tests, so one live answer serves the file.
const scheduledTasks = answerLiveRpc<{ readonly tasks: ReadonlyArray<unknown> }>(
  WS_METHODS.scheduledTasksSubscribe,
  { tasks: [] },
);

it("searches projects and threads from the rail, threads as the classic sidebar does", async () => {
  const [first, second] = [threadWithHistory("thread-a", 1), threadWithHistory("thread-b", 1)];
  using _environment = installFakeEnvironment([first, second]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    sidebarLayout: "project-rail",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const search = page.getByRole("combobox", { name: "Search projects and threads" });
  await expect.element(search).toBeVisible();
  await userEvent.fill(search, "thread-b");
  const results = page.getByRole("listbox", { name: "Search results" });
  const threads = results.getByRole("group", { name: /^Threads/ });
  await expect.element(threads.getByText(`Thread ${second.id}`)).toBeVisible();
  // No project is named like the thread, so Threads is the only section.
  await expect.element(results.getByRole("group", { name: /^Projects/ })).not.toBeInTheDocument();
  // The thread view focuses its composer once it loads; return to the search field first.
  await userEvent.click(search);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`),
  );
  // Opening a result clears the search, so the projects come back.
  await expect.element(results).not.toBeInTheDocument();
  await expect.element(search).toHaveValue("");

  // A click opens a result too; a press that never moves is not a drag.
  await userEvent.click(search);
  await userEvent.fill(search, "thread-a");
  await userEvent.click(threads.getByText(`Thread ${first.id}`));
  await vi.waitFor(() =>
    expect(router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${first.id}`),
  );
  await expect.element(search).toHaveValue("");

  // A project's name lists it under Projects, above the threads.
  await userEvent.click(search);
  await userEvent.fill(search, "render");
  await expect
    .element(results.getByRole("group", { name: /^Projects/ }).getByText("render"))
    .toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
});

it("lists the open project's threads in the column beside the rail", async () => {
  const [first, second] = [threadWithHistory("thread-a", 1), threadWithHistory("thread-b", 1)];
  using _environment = installFakeEnvironment([first, second]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    sidebarLayout: "project-rail",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const column = page.getByRole("region", { name: "Thread List" });
  await expect.element(column.getByRole("heading", { name: "render" })).toBeVisible();
  const open = column.getByRole("button", { name: new RegExp(`^Thread ${first.id},`) });
  await expect.element(open).toHaveAttribute("aria-current", "page");

  await userEvent.click(column.getByRole("button", { name: new RegExp(`^Thread ${second.id},`) }));
  await vi.waitFor(() =>
    expect(router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`),
  );

  // A filter belongs to its project: picking another one opens it on All.
  await userEvent.click(column.getByRole("radio", { name: /^Waiting/ }));
  await expect.element(column.getByRole("radio", { name: /^Waiting/ })).toBeChecked();

  // All Projects has no All filter: it opens on Waiting, and these quiet threads stay out.
  await userEvent.click(page.getByRole("button", { name: /All Projects/ }));
  await expect.element(column.getByRole("heading", { name: "All Projects" })).toBeVisible();
  await expect.element(column.getByRole("radio", { name: /^Waiting/ })).toBeChecked();
  await expect.element(column.getByRole("radio", { name: /^All$/ })).not.toBeInTheDocument();
  await expect
    .element(column.getByRole("button", { name: new RegExp(`^Thread ${first.id},`) }))
    .not.toBeInTheDocument();

  // Hiding the column leaves the rail, which can bring it back.
  await userEvent.click(column.getByRole("button", { name: "Hide Thread List" }));
  await expect.element(column).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Show Thread List" }));
  await expect.element(page.getByRole("region", { name: "Thread List" })).toBeVisible();
});

it("sending a message in a hidden project brings it back to the rail", async () => {
  const thread = threadWithHistory("thread-a", 1);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    sidebarLayout: "project-rail",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const column = page.getByRole("region", { name: "Thread List" });
  await expect.element(column.getByRole("heading", { name: "render" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Actions for render" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Hide Project" }));
  await vi.waitFor(() => expect(useProjectRailStore.getState().hiddenProjects).toHaveLength(1));

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("keep going");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(useProjectRailStore.getState().hiddenProjects).toEqual([]));
});

it("lists threads with an automation turned on under Automations, apart from their project", async () => {
  const [first, second] = [threadWithHistory("thread-a", 1), threadWithHistory("thread-b", 1)];
  using _environment = installFakeEnvironment([first, second]);
  const task = {
    id: "task-1",
    title: "Nightly check",
    prompt: "Check",
    enabled: true,
    schedule: { type: "interval", everyMs: 86_400_000 },
    projectId: PROJECT_ID,
    threadId: second.id,
    threadMode: "continue",
    nextRunAt: "2099-01-01T00:00:00.000Z",
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
  };
  scheduledTasks.set({ tasks: [task] });
  using _tasks = {
    [Symbol.dispose]: () => {
      scheduledTasks.set({ tasks: [] });
      localStorage.removeItem(`t3zip:automated-threads:v1:${ENVIRONMENT_ID}`);
    },
  };
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    sidebarLayout: "project-rail",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const column = page.getByRole("region", { name: "Thread List" });
  const automated = new RegExp(`^Thread ${second.id},`);
  await expect.element(column.getByRole("heading", { name: "render" })).toBeVisible();
  // The project lists only its other thread; the automated one waits in the closed bar below.
  const bar = column.getByRole("region", { name: "Automations" });
  await expect.element(bar).toBeVisible();
  await expect.element(column.getByRole("button", { name: automated })).not.toBeInTheDocument();
  await userEvent.click(bar.getByRole("button", { name: /^Automations/ }));
  await expect.element(bar.getByRole("button", { name: automated })).toBeVisible();

  // The rail's Automations view lists it on its own.
  await userEvent.click(page.getByRole("button", { name: /^Automations/ }).first());
  await expect.element(column.getByRole("heading", { name: "Automations" })).toBeVisible();
  await expect.element(column.getByRole("button", { name: automated })).toBeVisible();
  await expect
    .element(column.getByRole("button", { name: new RegExp(`^Thread ${first.id},`) }))
    .not.toBeInTheDocument();

  // Opened from anywhere else, the column follows it to Automations.
  await userEvent.click(page.getByRole("button", { name: /All Projects/ }));
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: second.id },
  });
  await expect.element(column.getByRole("heading", { name: "Automations" })).toBeVisible();
});

/** The rail on a thread's project, without what earlier tests left chosen in it. */
async function renderRailOn(threadId: string) {
  useProjectRailStore.setState(useProjectRailStore.getInitialState(), true);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    sidebarLayout: "project-rail",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${threadId}`] }),
  );
  await router.load();
  return Object.assign(await render(<AppRoot router={router} />, { router: false }), {
    // The app's own router, for the route it ends on.
    appRouter: router,
  });
}

it("turns a project's manager on from its menu and sets it up on the first click", async () => {
  const thread = threadWithHistory("thread-a", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    capabilities: { projectManagers: true },
  });
  const patches: Array<unknown> = [];
  using _settings = answerRpc(WS_METHODS.serverUpdateSettings, (input: { patch: unknown }) => {
    patches.push(input.patch);
    return Effect.succeed({});
  });
  await using _app = await renderRailOn(thread.id);

  const column = page.getByRole("region", { name: "Thread List" });
  await expect.element(column.getByRole("heading", { name: "render" })).toBeVisible();
  await expect.element(column.getByRole("button", { name: /Manager/ })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Actions for render" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Turn On Manager" }));
  await vi.waitFor(() =>
    expect(patches).toMatchObject([
      { projectManagers: { [PROJECT_ID]: { enabled: true, threadId: null } } },
    ]),
  );
});

it("starts the manager with its brief when a project has none yet", async () => {
  const thread = threadWithHistory("thread-a", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    capabilities: { projectManagers: true },
    settings: {
      projectManagers: {
        [PROJECT_ID]: { enabled: true, threadId: null, since: "2026-03-17T19:00:00.000Z" },
      },
    },
  });
  const launches: Array<{ readonly threadId: string }> = [];
  using _launch = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: { threadId: string }) => {
      launches.push(input);
      return Effect.succeed({ threadId: input.threadId });
    },
  );
  const patches: Array<unknown> = [];
  using _settings = answerRpc(WS_METHODS.serverUpdateSettings, (input: { patch: unknown }) => {
    patches.push(input.patch);
    return Effect.succeed({});
  });
  await using _app = await renderRailOn(thread.id);

  const column = page.getByRole("region", { name: "Thread List" });
  await userEvent.click(column.getByRole("button", { name: /Manager.*Set Up/ }));
  await vi.waitFor(() =>
    expect(launches).toMatchObject([
      {
        projectId: PROJECT_ID,
        title: "Manager",
        workspaceStrategy: { type: "root" },
        initialMessage: { text: expect.stringContaining("You are the manager") },
      },
    ]),
  );
  // The new thread is recorded as the project's manager and pinned.
  await vi.waitFor(() =>
    expect(patches).toMatchObject([
      { projectManagers: { [PROJECT_ID]: { enabled: true, threadId: launches[0]?.threadId } } },
    ]),
  );
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("thread.pin"),
  );
});

it("keeps the manager above the list, out of its threads", async () => {
  const [first, second] = [threadWithHistory("thread-a", 1), threadWithHistory("thread-b", 1)];
  using _environment = installFakeEnvironment([first, second], {
    capabilities: { projectManagers: true },
    settings: {
      projectManagers: {
        [PROJECT_ID]: { enabled: true, threadId: second.id, since: "2026-03-17T19:00:00.000Z" },
      },
    },
  });
  await using _app = await renderRailOn(first.id);

  const column = page.getByRole("region", { name: "Thread List" });
  const rows = column.getByRole("button", { name: /^Thread / });
  await expect
    .element(rows.first())
    .toHaveAttribute("aria-label", expect.stringContaining(second.id));
  expect(rows.elements()).toHaveLength(2);
  await userEvent.click(page.getByRole("button", { name: "Actions for render" }));
  await expect.element(page.getByRole("menuitem", { name: "Open Manager" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Turn Off Manager" })).toBeVisible();
});

it("lists a project's thread groups by name, each folding its own threads", async () => {
  const group = { id: "group-1", name: "Checkout work" };
  const grouped = { ...threadWithHistory("thread-a", 1), group };
  const loose = threadWithHistory("thread-b", 1);
  using _environment = installFakeEnvironment([grouped, loose], {
    settings: { threadGroupsEnabled: true },
  });
  await using _app = await renderRailOn(loose.id);

  const column = page.getByRole("region", { name: "Thread List" });
  const block = column.getByRole("region", { name: "Checkout work" });
  const inBlock = block.getByRole("button", { name: new RegExp(`^Thread ${grouped.id},`) });
  await expect.element(inBlock).toBeVisible();
  await expect
    .element(block.getByRole("button", { name: new RegExp(`^Thread ${loose.id},`) }))
    .not.toBeInTheDocument();
  await userEvent.click(block.getByRole("button", { name: /Checkout work/ }));
  await expect.element(inBlock).not.toBeInTheDocument();
  await expect
    .element(column.getByRole("button", { name: new RegExp(`^Thread ${loose.id},`) }))
    .toBeVisible();
  localStorage.removeItem("t3zip:rail:collapsed-groups:v1");
});

it("lists only projects with a thread working or waiting, plus the open one", async () => {
  const [open, busy, finished] = ["render", "busy", "finished"].map((name) => ({
    ...threadWithHistory(`thread-${name}`, 1),
    ...(name === "render" ? {} : { projectId: ProjectId.make(`project-${name}`) }),
    ...(name === "busy" ? { running: true as const } : {}),
  })) as [
    ReturnType<typeof threadWithHistory>,
    ReturnType<typeof threadWithHistory>,
    ReturnType<typeof threadWithHistory>,
  ];
  using _environment = installFakeEnvironment([open, busy, finished], {
    extraProjects: ["busy", "finished"].map((title) => ({
      id: ProjectId.make(`project-${title}`),
      title,
    })),
  });
  await using _app = await renderRailOn(open.id);

  const list = page.getByRole("list", { name: "Projects" });
  const rows = () =>
    [...list.element().querySelectorAll("li")].map(
      (row) => /render|busy|finished/.exec(row.textContent)?.[0],
    );
  await vi.waitFor(() => expect(rows().toSorted()).toEqual(["busy", "finished", "render"]));
  await userEvent.click(page.getByRole("button", { name: "Show Working or Waiting Only (1)" }));
  await vi.waitFor(() => expect(rows().toSorted()).toEqual(["busy", "render"]));
  await userEvent.click(page.getByRole("button", { name: "Show Quiet Projects" }));
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
});

it("copies the same link from a thread's row as its menu does, beside an icon-only Settle", async () => {
  const thread = threadWithHistory("thread-a", 1);
  using _environment = installFakeEnvironment([thread]);
  await using _app = await renderRailOn(thread.id);
  const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue();
  using _restore = { [Symbol.dispose]: () => write.mockRestore() };
  const copied = async (index: number) => {
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(index + 1));
    const item = write.mock.calls[index]![0][0]!;
    return Promise.all(
      item.types.map(async (type) => [type, await (await item.getType(type)).text()]),
    );
  };

  const column = page.getByRole("region", { name: "Thread List" });
  const row = column.getByRole("button", { name: new RegExp(`^Thread ${thread.id},`) });
  await userEvent.hover(row);
  const settle = column.getByRole("button", { name: `Settle Thread ${thread.id}` });
  await expect.element(settle).toBeVisible();
  expect(settle.element().textContent).toBe("");
  await userEvent.click(column.getByRole("button", { name: `Copy link to Thread ${thread.id}` }));
  const fromRow = await copied(0);
  await expect.element(page.getByText("Thread copied")).toBeVisible();

  await userEvent.click(row, { button: "right" });
  await userEvent.click(page.getByText("Copy link", { exact: true }));
  expect(await copied(1)).toEqual(fromRow);
  expect(fromRow.find(([type]) => type === "text/plain")?.[1]).toContain(thread.id);
});

it("sorts A to Z inside folders, lists projects without them, and goes back to the user's order", async () => {
  const open = threadWithHistory("thread-a", 1);
  using _environment = installFakeEnvironment([open], {
    extraProjects: ["zebra", "yak", "apple"].map((title) => ({
      id: ProjectId.make(`project-${title}`),
      title,
    })),
  });
  await using _app = await renderRailOn(open.id);

  const list = page.getByRole("list", { name: "Projects" });
  const rows = () =>
    [...list.element().querySelectorAll("li")].map(
      (row) => /work|zebra|yak|apple|render/i.exec(row.textContent)?.[0],
    );
  await userEvent.click(list.getByText("zebra"), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "New Folder…" }));
  await userEvent.fill(page.getByRole("textbox", { name: "Folder name" }), "work");
  await userEvent.keyboard("{Enter}");
  await userEvent.click(list.getByText("apple"), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Move Down" }));
  await vi.waitFor(() => expect(rows()).toEqual(["render", "apple", "yak", "work", "zebra"]));

  await userEvent.click(page.getByRole("button", { name: "Sort A to Z" }));
  await vi.waitFor(() => expect(rows()).toEqual(["work", "zebra", "apple", "render", "yak"]));
  await userEvent.click(page.getByRole("button", { name: "Show Without Folders" }));
  await vi.waitFor(() => expect(rows()).toEqual(["apple", "render", "yak", "zebra"]));
  await userEvent.click(page.getByRole("button", { name: "Back to My Order" }));
  await vi.waitFor(() => expect(rows()).toEqual(["render", "apple", "yak", "zebra"]));
  await userEvent.click(page.getByRole("button", { name: "Show Folders", exact: true }));
  await vi.waitFor(() => expect(rows()).toEqual(["render", "apple", "yak", "work", "zebra"]));
});

it("lists only the projects the user wrote in during the past 24 hours", async () => {
  const now = Date.parse("2026-03-18T12:00:00.000Z");
  vi.setSystemTime(now);
  using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
  const hoursAgo = (hours: number) => DateTime.makeUnsafe(now - hours * 60 * 60 * 1000);
  const open = { ...threadWithHistory("thread-a", 1), userWroteAt: hoursAgo(23) };
  const old = {
    ...threadWithHistory("thread-old", 1),
    projectId: ProjectId.make("project-old"),
    userWroteAt: hoursAgo(25),
  };
  using _environment = installFakeEnvironment([open, old], {
    extraProjects: [{ id: ProjectId.make("project-old"), title: "zebra" }],
  });
  await using _app = await renderRailOn(open.id);

  const list = page.getByRole("list", { name: "Projects" });
  await expect.element(list.getByText("zebra")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Show Past 24 Hours Only (1)" }));
  await expect.element(list.getByText("zebra")).not.toBeInTheDocument();
  await expect.element(list.getByText("render")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Show Older Projects" }));
  await expect.element(list.getByText("zebra")).toBeVisible();
});

it("keeps running threads in a closed Working bar at the bottom of a project's list", async () => {
  using _bar = {
    [Symbol.dispose]: () => localStorage.removeItem("t3zip:rail:working-bar-open:v1"),
  };
  const quiet = threadWithHistory("thread-a", 1);
  const busy = { ...threadWithHistory("thread-busy", 1), running: true as const };
  using _environment = installFakeEnvironment([quiet, busy]);
  await using _app = await renderRailOn(quiet.id);

  const column = page.getByRole("region", { name: "Thread List" });
  const bar = column.getByRole("region", { name: "Working" });
  const row = column.getByRole("button", { name: new RegExp(`^Thread ${busy.id},`) });
  const quietRow = column.getByRole("button", { name: new RegExp(`^Thread ${quiet.id},`) });
  await expect.element(quietRow).toBeVisible();
  await expect.element(bar).toBeVisible();
  await expect.element(row).not.toBeInTheDocument();
  expect(bar.element().getBoundingClientRect().top).toBeGreaterThan(
    quietRow.element().getBoundingClientRect().bottom,
  );

  // Open, it lists the thread once, and stays open when the thread is opened from it.
  await userEvent.click(bar.getByRole("button", { name: /^Working/ }));
  await expect.element(row).toBeVisible();
  await userEvent.click(row);
  await expect.element(row).toHaveAttribute("aria-current", "page");
});

it("lists a project's settled threads at the bottom and reopens one", async () => {
  const open = threadWithHistory("thread-a", 1);
  // Its own id: an unanswered command from another test would hold this thread's Reopen.
  const settled = {
    ...threadWithHistory("thread-settled", 1),
    title: "Casino pricing",
    settled: true as const,
  };
  const other = {
    ...threadWithHistory("thread-c", 1),
    title: "Freight routes",
    settled: true as const,
  };
  using _environment = installFakeEnvironment([open, settled, other]);
  await using _app = await renderRailOn(open.id);

  const column = page.getByRole("region", { name: "Thread List" });
  const bar = column.getByRole("region", { name: "Settled" });
  const row = bar.getByText("Casino pricing");
  await expect.element(bar.getByRole("button", { name: /^Settled\D*2\D*$/ })).toBeVisible();
  await expect.element(row).not.toBeInTheDocument();
  await userEvent.click(bar.getByRole("button", { name: /^Settled/ }));
  await expect.element(row).toBeVisible();

  await userEvent.click(bar.getByRole("button", { name: "Reopen Casino pricing" }));
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "thread.unsettle", threadId: settled.id }),
    ),
  );
  await expect.element(bar.getByText("Freight routes")).toBeVisible();
});

it("lands a wand rewrite in its own thread after the user has opened another", async () => {
  const [first, second] = [threadWithHistory("thread-a", 1), threadWithHistory("thread-b", 1)];
  using _environment = installFakeEnvironment([first, second]);
  const serve = globalThis.fetch;
  let answer: ((text: string) => void) | null = null;
  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.includes("/api/voice/optimize-prompt")) return serve(input, init);
    return new Promise((resolve) => {
      answer = (text) => resolve(Response.json({ text }));
    });
  };
  await using _app = await renderRailOn(first.id);
  const column = page.getByRole("region", { name: "Thread List" });
  const open = (id: string) =>
    userEvent.click(column.getByRole("button", { name: new RegExp(`^Thread ${id},`) }));
  const editor = page.getByTestId("composer-editor");

  await userEvent.click(editor);
  await userEvent.keyboard("fix login");
  await userEvent.click(page.getByRole("button", { name: "Optimize prompt" }));
  await vi.waitFor(() => expect(answer).not.toBeNull());
  await open(second.id);
  await expect.element(editor).not.toHaveTextContent("fix login");
  answer!("Fix the login redirect.");

  await open(first.id);
  await expect.element(editor).toHaveTextContent("Fix the login redirect.");
  await expect.element(page.getByRole("button", { name: "Undo optimize" })).toBeVisible();
});

it("removes a project and its threads from its menu, once confirmed", async () => {
  const thread = threadWithHistory("thread-a", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    extraProjects: [{ id: ProjectId.make("project-other"), title: "other" }],
  });
  const mutations: Array<unknown> = [];
  using _mutate = answerRpc(WS_METHODS.projectsMutate, (input: { projectId: string }) => {
    mutations.push(input);
    removeFakeProject(input.projectId);
    return Effect.succeed({ sequence: 2 });
  });
  await using app = await renderRailOn(thread.id);
  const choose = async (answer: string) => {
    await userEvent.click(page.getByRole("button", { name: "Actions for render" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Remove Project…" }));
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByText(/delete its 1 thread/)).toBeVisible();
    // By keyboard: without the app's styles, the dialog's backdrop lies over its buttons.
    (dialog.getByRole("button", { name: answer }).element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(dialog).not.toBeInTheDocument();
  };

  await choose("Cancel");
  expect(mutations).toEqual([]);

  await choose("Confirm");
  await vi.waitFor(() =>
    expect(mutations).toMatchObject([
      { type: "project.delete", projectId: PROJECT_ID, force: true },
    ]),
  );
  await expect
    .element(page.getByRole("button", { name: "Actions for render" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Actions for other" })).toBeInTheDocument();
  await vi.waitFor(() => expect(app.appRouter.state.location.pathname).not.toContain(thread.id));
});
