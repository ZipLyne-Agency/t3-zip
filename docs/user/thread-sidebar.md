# Working with threads

## Start a thread

Choose **New thread** and a project. On web or desktop, Shift-click to use the current project. Mobile reuses the last project unless you turn off **Settings → General → Use last project**.

Threads in one checkout share files and a branch. Choose **New worktree** for isolation, or **New thread in this worktree** in the branch toolbar to share one. On web and desktop, Shift-click several models in a new Git thread to give each the same prompt in its own worktree.

Press `Cmd/Ctrl+Enter` to send and open another draft or, from an idle thread, advance to the next thread. Add Shift if that's already your send shortcut.

### Start without a project

Pick **No project** (`mod+alt+n` on web or desktop). **Turn into project** keeps the scratch folder in place. Use [Git actions](./source-control.md#show-git-actions) → **Initialize Git** for version control. Deleting the thread leaves its folder under `~/.t3/scratch`. Scratch threads aren't available inside a Git-managed T3 data directory.

## Move or repair a thread

Choose **Move to project…** on an idle thread. The conversation, its side chats and [subagents](./subagents.md), and its link follow you. Files stay behind. A side chat or subagent that is still working, or a subagent with its own worktree, blocks the move. [Moving between machines](./remote-access.md#continue-a-thread-on-another-machine) can transfer files too.

For a missing workspace, restore it and choose **Check again**, **Choose folder** for a worktree, or **Continue without project** for an empty folder. **Change project folder** affects every thread using that project folder.

## Find and organize work

- Search by title, branch, PR, project or message with `Cmd/Ctrl+K` or mobile thread search. Quote an exact phrase. Missing results? On web or desktop check **Projects → All environments** beside Search. Drag the left window edge to restore a hidden sidebar.
- **Copy reference** prefers the PR. Use **Copy link** (**Copy thread** on mobile) for the conversation or **Copy other → Thread ID** for scripts.
- Pin or drag threads to reorder them. On mobile use **Arrange threads**. **Settings → General → Working section** moves busy threads out of Active until they finish or need you. **Boring sidebar (group by project)** disables this and manual thread ordering.
- Enable **Settings → Labs → Thread groups** on each machine. From the thread menu choose **Add to group**, **Move to group** or **Remove from group** (long-press → **More** on mobile). Use the group menu to start a thread, edit or ungroup. Reopen a settled member to find a fully settled group. Joining an entirely snoozed group can snooze the new member too.

In T3 Zip's thread column, a project's **All** list keeps running threads in a **Working** bar at the bottom. The bar starts closed, shows how many are running, and stays the way you leave it.

**Links** (web/desktop): The thread details card lists the web pages the agent linked to in the thread, latest first, each with a short description from its message. GitHub pull requests, issues, and commits are left out. Hover a link to copy it or open it in your system browser, or right-click it for every option.

### Sort projects A to Z

In the project rail on web and desktop, the **A to Z** button beside **Projects** sorts your folders by name and the projects inside each one by name, then lists the projects outside folders by name. New and renamed projects land in the right place on their own.

Select the button again to go back to your own order. While the list is A to Z you can't drag projects, and **Move Up** and **Move Down** are off, but a project's menu still changes its folder. The phone's project drawer has the same button, and the choice applies on both.

### Choose where a project's new threads run

When a project is open on more than one machine, right-click it in the project rail and choose **New Threads Run On**, then a machine. Every new thread you open in that project starts there: from the **+** button, the keyboard shortcut, search, or the phone. You can still switch a single thread in the **Run on** picker beside its message box.

If that machine is offline, the new thread still opens on it and says so. Choose **Automatic** to go back to the default. The phone's project drawer has the same menu when you hold a project, and the choice applies on both.

### Show projects without folders

The list button beside **A to Z** shows every project in one list with no folders, in A to Z or in your own order. Select it again to bring the folders back as you left them. Making a new folder brings them back too. The button shows once you have a folder, on the phone as well, and each device keeps its own choice.

### Show only projects from the past 24 hours

The clock button lists only the projects where you wrote a message in the past 24 hours. Messages from agents and schedules don't count, and threads you have settled or muted since still do. It works together with the other buttons, on the phone too, and each device keeps its own choice.

### Show only active projects

In the project rail on web and desktop, the activity button beside **Projects** lists only projects with a thread that is working or waiting for you, which includes a failed one. Finished and muted threads don't count. The project you have open stays in the list. The button works together with **A to Z** and the favorites star, and the phone's project drawer has it too. Each device keeps its own choice.

### Copy a thread's link from the list

In the project rail's thread list on web and desktop, hover a thread and select the copy icon. It copies the same thing as **Copy link** in the thread's menu, so pasting it into a chat gives the agent that thread. The check icon beside it settles the thread, and in **Done** the eraser clears it.

### Project managers

In the project rail on web and desktop, open a project's menu and choose **Turn On Manager**. The project's thread list then has a **Manager** row at the top. The first click starts the manager, a pinned thread that keeps the project's other threads moving. It is off for every project until you turn it on.

- **Ask what's going on.** The manager lists what needs your answer, what is stuck or failed, what is running, and what finished. Questions are numbered.
- **Answer once.** Reply by number or in your own words, and the manager passes each answer to its thread. Only you can approve a permission request, so it links you to that thread.
- **Give it work.** It sends the work to the thread that owns it, or starts a new one.

While it is on, the manager gets a note when another thread in the project finishes, fails, or waits on you and you have not opened it, and when a working thread does nothing for 30 minutes (2 hours while it waits on a subagent or a background command). When carrying on would fix a stuck or failed thread, the manager sends it one message to carry on and tells you. It asks before it interrupts, restarts, settles, or archives a thread, and before any commit, push, or deploy.

Notes are gathered, and each one runs the manager's model. After several notes in a row, they stop until you write to the manager. Muted, snoozed, and set-aside threads send none. After an update that changes the manager's job, a running manager gets the new instructions as a note.

**Turn Off Manager** stops the notes, turns away messages from other threads, and keeps the thread. You can still write to it yourself. The phone lists the manager as a normal pinned thread. Turning a manager on or off needs web or desktop. When one rail row stands for copies of a project on several machines or folders, the manager covers only the row's main copy.

## Settle, snooze, and archive

Use the thread menu. On web and desktop, `mod+z` undoes a change while the notice is visible.

- **Snooze** until a preset time, **Custom…** or **Indefinitely**. Work continues. Input requests, errors and messages can wake it early. Expand **Snoozed** in the sidebar and choose **Wake thread**. Edit presets in **Settings → Threads → Snooze options**.
- **Settle** keeps the thread searchable. Reopen from **Settled** or send a message. Idle terminals close and [settle actions](./t3-json.md) can run. Check [worktree cleanup](./project-settings.md#storage-cleanup) before leaving uncommitted work.
- **Archive** removes it from search and blocks messages, including scheduled tasks. Restore in **Settings → Archive**.
- **Automatic settlement** is off in T3 Zip: a thread settles only when you settle it. Turn a rule on in **Settings → Threads** and the server settles threads after some days of inactivity, or when [their PR](#link-a-pull-request) merges or closes, even while your apps are closed. Active work, pending questions or approvals, and background work the agent is waiting for block automatic settlement. Set the rules per environment or for **All environments**, including **Keep threads with a PR**. You can ask an agent to merge a PR and keep the thread open. With the built-in merge tool, that PR stays linked and its merge cannot settle the thread, even after a later wake. The inactivity rule still applies.
- **Find a project's settled threads (T3 Zip)**: Open the project and click **Settled** at the bottom of its thread list. **Reopen** puts a thread back in the list. **Set Aside → Settled** lists them across every project. On mobile, pick the project in the thread list's filter and expand **Settled**.

On web and desktop, drag from **Settle**, **Un-settle** or **Wake** across several rows. Press `Esc` to cancel.

![Dragging down from one thread's Settle button selects the threads below it; releasing settles all of them and the Settled count goes up](./images/drag-to-settle.webp)

### Mute a thread

Choose **Mute notifications** from a thread's menu to stop its alerts on every device (desktop and browser notifications, sounds, in-app toasts, mobile push). Pick **Until I unmute**, one of your snooze options, or **Custom…**.

- **Status**: A muted thread keeps showing its status; web and desktop also show a crossed-out bell. Runs that finish while muted do not get the Done marker.
- **Position**: Scheduled and automated runs leave a muted thread where it is: a settled thread stays in **Settled**, never moves onto the Working shelf, and does not move up the list. A message you send brings it back as usual.
- **Ending**: Choose **Unmute notifications**, or let a timed mute run out. A thread still waiting on your approval or answer alerts you then; runs that finished or failed during the mute stay quiet.
- **Scheduled tasks**: A task that starts a new thread for each run opens a fresh, unmuted thread every time.

### Finish a thread later

Choose **Finish later** from a thread's menu to set it aside without a timer. It leaves the tabs, the pinned list, and the Working and Done lists. On desktop it waits on the **Later** shelf in the rail and in a collapsible **Later** row in the thread column, above **Muted**. On the phone it waits in a collapsed **Later** shelf in the All list, between Working and Snoozed.

- **Coming back**: Choose **Back to lists** from its menu, press **Bring Back** on the shelf, or send it a message yourself. Scheduled tasks, notifications, and finished subagents leave it on the shelf.
- **Status**: A thread set aside keeps running and keeps its notifications. Its shelf row shows when it needs you, failed, or is working.
- **Other states**: Later wins over pinned, snoozed, and muted while it lasts. Settling the thread takes it off the shelf. A fork starts in the lists.

### Lock a thread

Choose **Lock thread** to protect a thread from being cleared. A locked thread shows a lock icon and loses its settle and archive swipes on the phone. Nobody can settle or archive it, whether by hand, by auto-settle, from the phone, or by an agent, until you choose **Unlock thread**. Deleting still works, behind its usual confirmation.

## Link a pull request

Open PRs matching the branch link automatically. Right-click a PR link on web or desktop to link or unlink it. When you turn on automatic settlement, idle days or a merged or closed PR can settle a thread. Other open linked PRs prevent PR-based settlement. Active work and pending input block automatic settlement.

Change the rules in **Settings → Threads** or choose the thread title → **Auto-settle behavior → Never**. See [PR watching](./source-control.md#linked-pull-requests-and-watching).

## Resume after a usage limit

Choose **Resume** in an empty composer after reset. If the provider gives a reset time, choose **Resume at reset** or **Snooze until reset**. Set defaults in **Settings → Threads**. A thread set to resume continues early once its usage readings show the used-up limit clearing. Choose **Cancel auto-resume** to stop retries.

- **Delegated work** can wait up to five minutes for a known quota reset. For longer waits, the parent receives the limit and reset time. Settling or archiving the parent prevents automatic retries of its local subagents. A **Resume at reset** choice on the child still applies. Cancel a task you’ve replaced so it stays stopped.
- **Workflow steps** follow the workflow’s retry policy. You can still choose **Resume at reset** on a specific step.

## Side chats

On web or desktop send `/side <question>` or `/btw <question>`, or select reply text and choose **Ask in side chat**. The side chat shares the parent's folder, permissions and starting context. Find it under **Side chats** in thread details or above the mobile composer. Choose **Add to chat** to bring back results. Deleting or archiving the parent also affects its side chats.

![The right panel, highlighted, open beside a thread. Its + button opens a new tab: Browser, Terminal, Files, Diff, Pull request, Linked items, Device, or Side chat](./images/right-panel.webp)

Side chats and [subagents](./subagents.md) open beside the thread. Cmd/Ctrl-click to open in the main view. Change the default in **Settings → Chat**. For a separate desktop window enable **Settings → Labs → Thread pop-out windows** and choose **Pop out into window** from the thread menu.
