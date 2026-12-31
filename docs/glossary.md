# Glossary

An interactive project planner with a Gantt chart and swimlane view. Users place **Tasks** on a calendar grid, group them under **Teams**, and route them through **Lanes**. State lives locally and optionally syncs to Supabase in real time.

## Language

### Domain

**Task**:
A scheduled unit of work with a title, start date, duration in weeks, optional notes, color, and assignment to a Team and Lane. It may be a **Milestone** and may have **Dependencies**.
_Avoid_: Item, card, ticket.

**Milestone**:
A Task with `milestone: true`. It marks a point, so it occupies exactly one week (`duration` 1) and cannot be resized. It keeps title, notes, Team, Lane, Due date, Todos and done state like any Task.

**Dependency**:
A finish-to-start link, stored as `dependsOn` on the successor Task: the ids of its predecessors in the same Project. It is in **conflict** when the successor starts before the last week of the predecessor has ended. The app shows conflicts, it never moves Tasks by itself. Ids of deleted Tasks may remain and are ignored when reading, so that Undo of the delete restores the link; only opening or importing a Project removes unknown ids.
_Avoid_: Link, relation, blocker.

**Todo**:
A subtask of a Task or Personal task with title, status (`open`, `in_progress`, `done`) and optional due date. A Task with Todos is done exactly when all of them are done.
_Avoid_: Checklist item, step.

**Due date**:
The day a Task has to be finished. The explicit `dueDate`, else the last day of the Task's bar (the _effective_ due date).

**Personal task**:
A task of one user that belongs to no Project and has no bar. Shown only in **My tasks**.

**My tasks**:
The overview (`/tasks`) of the Tasks of all accessible Projects and the user's Personal tasks.
_Avoid_: Backlog, dashboard.

**Team**:
A named group that owns Tasks. Has an ordered list of Lanes and a per-user `collapsed` flag.
_Avoid_: Group, category.

**Lane**:
An ordered row within a Team. A Task either sits in a Lane or in the Team's default row.
_Avoid_: Row, track, channel.

**Project**:
The top-level container. Holds Tasks, Teams, Lanes, a title, and shared/per-user view settings.
_Avoid_: Plan, workspace.

**Staging**:
A per-Team row below the Lanes of a swimlane Team, holding the Team's Tasks that have no Lane. Staged Tasks have a start date like any other Task and are packed one after another from the start of the **View**. Since the View is per user, only the order of a row is shared: **Cloud sync** writes its start dates only when the order changes or a Task joins it. Distinct from Lanes.
_Avoid_: Backlog, inbox.

**Unassigned group**:
A pseudo-Team that owns Tasks with no `teamId`. Renders like a Team but is not persisted as one.

**Drag intake**:
The state machine in `useDragDrop` that owns drag lifecycle (mousedown / mousemove / mouseup), hover detection, and source/target container inference. Stateful; reacts to DOM events. Does not compute new Task positions itself — delegates to **Drag projection**.

**Drag projection**:
A pure function `projectDrag(allTasks, dragOp) → nextTasks` that produces the complete next Task state for a drag. Owns geometric delta application, team/lane reassignment, collision resolution (swimlane push, staging compaction, gantt insertion), and source-container fallout. Both the live drag preview and the commit at drop call it with the same `dragOp` so the user sees exactly what gets saved. Gantt `position` re-indexing is a commit-only normalization layered on top. Lane push/clamp helpers (`resolvePushOnMove`, `resolvePushOnResize`, `clampResizeLeft`, `resolvePushBlock`) and the week-index math live as private internals inside `utils/dragProjection.js` — they have no other callers.

**Staging utils**:
The cross-cutting helpers for the **Staging** row. `getStagingTasks(tasks, teamId)` returns staging Tasks of a Team sorted by `startDate`; `compactStagingRow(stagingTasks, anchorDate)` packs them contiguously from an anchor. Used by Drag projection, by `useTaskActions` when a new Staging Task is added, by `useDeleteWorkflow` after a Staging delete, and by App when the View's start date or the Teams change. Lives in `utils/staging.js`.

**History entry**:
One observable change to the Project, recorded for Undo/Redo and cross-session history. Shape: `{id, timestamp, userId, action, entityType, entityId, entityName, changes}` where `action ∈ {created, updated, deleted, moved, resized}` and `entityType ∈ {task, team, lane, project}`. `changes` maps field → `{from, to}`; for `deleted` entries it also carries `_snapshot` (the full entity payload) so the deletion is reversible cross-session (a deleted Lane's snapshot also carries its `teamId` and `index`). For `notes`, `from`/`to` are plain text for display and `rawFrom` keeps the previous formatted value for restoring. Schema and pure operations on it live in **History core**.

**History core**:
The pure module (`utils/historyCore.js`) that owns the **History entry** schema and three operations: `detectChanges(prevSnapshot, nextSnapshot, {projectId}) → rawEntries` (diff two Project snapshots into entries, including Project title), `stampEntries(rawEntries, {userId, now}) → entries` (assign id/timestamp/userId), and `reconstructStateAt(targetEntryId, history, currentSnapshot)` (reverse-apply newer entries to recover earlier state). Snapshot shape: `{tasks, teams, title}`. The `useUndoRedo` hook is a React binding around these three functions — it owns refs, debounce, undo/redo stacks, and the React mutations, but builds zero entries itself. Undo and Redo of a step are applied by `utils/undoMerge.js`, which reverts only the own change of the step (ADR-0006). Cloud sync of history entries is handled separately by `useSupabaseProject` which maps the schema to/from snake_case.

**View**:
Per-user, per-project sight settings. Includes the visible window of weeks (`viewStartDate` = leftmost Monday, `weeksShown`) **and** `unassignedCollapsed` (collapse state of the Unassigned group). Per-Team `collapsed` flags ride along in the same `user_project_settings` row but live on the Team objects themselves. Owned by `useProjectView` (`useProjectViewState` + `useProjectViewSave`); cloud LOAD is orchestrated by `useCloudBoot` because the loaded `collapsedTeamIds` must be merged into Team objects before the first `setTeams`. **Density** is also per-user but lives in a different DB table (`user_settings`, project-independent) and is owned by `useUserDensity` — not part of View.

### Sync

**Echo**:
A `postgres_changes` event that Supabase fires back to the originating client after that client's own write. It may arrive long after the write, so it must be recognized then and filtered out, or it would overwrite a newer local change. It is applied after all if a remote event for the same object arrived first: that one was committed before the own write, and only the Echo restores what the DB holds now.

**Pending flush**:
A local write sent to Supabase whose **Echo** is still to come. Listed per id in send order with the **Fingerprint** of what the DB will return (`pendingFlushRegistry`). An entry is consumed by its Echo (together with older ones, whose Echoes are lost), removed when the write fails, and expires after 30 seconds, or 5 seconds after a Resync. An event that matches no entry is a remote change. It is merged field by field: a field the user changed since the last send stays local.

**Fingerprint**:
A stable hash of a Task/Team/Lane payload, computed identically on send and on receive. Two payloads with the same fields produce the same Fingerprint regardless of object identity. Payloads are first passed through the DB mappers, so that filled in defaults and the columns Postgres leaves out of an event (`notes`, `todos`) do not matter.

**Realtime channel**:
The Supabase channel subscription. Owns transport — subscribe, presence, reconnect on network change, periodic health check. Knows nothing about Pending flushes. Surfaces two distinct callbacks: `onReconnect` fires only when a new channel was actually established (after channel error, health-check failure, or visibility/focus/online while the channel was not joined); `onResumeFromIdle({ trigger })` fires when the user returns to the tab (visibility/focus) or the network comes back online and the channel is still joined. The Sync layer decides what to do with each — today both trigger a Resync, but the policy lives on the Sync side, not in transport.

**Cloud sync**:
The bidirectional sync invariant. Owns the diff (local → DB), the flush, the Pending flush map, and the Echo filter. Consumes raw events from the Realtime channel. Implemented by the **Cloud sync coordinator**.

**Cloud sync coordinator**:
The plain-JS object that implements Cloud sync. Owns per-kind baselines, the Pending flush registry, debounce timers, in-flight promise gates, and cross-kind flush ordering (Teams flush before Tasks so foreign keys resolve). An unsaved local delete wins over a remote update. A remote Task event never points a Task back at a Team or Lane deleted here. A baseline is the state the DB is known to hold; it advances for each successful operation. What differs from it is unsaved and is sent again after the next change of any kind or the next Resync, never by the failed flush itself. Each Project gets its own state. Leaving a Project (another Project id, or `dispose()`) sends its unsaved changes, Teams before Tasks, without touching React state or reporting results any more; `flushNow()` sends them when the tab closes, without any guarantee. Constructed with `sbProject` and React mutators (`applyTasks`, `applyTeams`, `applyTitle`); exposes `noteLocalChange(kind, current)`, `onRemoteEvent(kind, event)`, `resync(loaders)`, `flushNow()`, `dispose()`. Kinds are `task`, `team` (owns Lanes as children), and `title`. The `useCloudSync` hook is a thin React binding around it. Tested without React via in-memory mutators + a stub `sbProject`.

**Resync**:
A full reload of Tasks/Teams/Lanes and the Project title from the DB, triggered on focus, visibility change, network online, or reconnect. It is a three-way merge per object between the old baseline, the local state and the server snapshot: unsaved local changes win and are sent afterwards, everything else comes from the server. An object deleted by others only returns if it has unsaved changes (or holds an unsaved Lane). Flushes wait while the snapshot is loading, and remote events that arrive meanwhile are applied to it. For viewers the server state simply replaces the local one.

**Suspicious bulk delete**:
A single local change that removes ≥50% of Teams or Lanes (minimum 3) with no compensating adds. Lanes removed together with their Team are not counted. Almost always indicates a partial DB read overwrote local state, not real user intent. Those removals, and the Task deletions and reassignments that hang on them, are never sent: not after later changes, not when leaving the Project. They stay refused until most of what was removed is back locally (Lanes of a Team that is then deleted go with it), and a Resync restores it from the server. Deletions made one after another are not added up.

## Relationships

- A **Project** has many **Teams** and many **Tasks**.
- A **Team** has many **Lanes**.
- A **Task** belongs to one **Project**, optionally one **Team**, optionally one **Lane**.
- A **Task** of a swimlane **Team** without a **Lane** lives in that Team's **Staging** row.
- **Cloud sync** consumes events from **Realtime channel**; **Realtime channel** does not know about **Cloud sync**.
- **Pending flushes** and **Echoes** are matched by **Fingerprint**, not by id alone.

## Example dialogue

> **Dev:** "User A edits a **Task** while User B is editing the same **Task**. What happens?"
> **Architect:** "Both clients send a flush. Each marks their own write as a **Pending flush** keyed by id + **Fingerprint**. When A receives B's change, the **Fingerprint** differs from A's pending payload — so A accepts it, and takes its own **Echo** as well if that follows. Whichever flush lands at the DB second wins the row; this is last-writer-wins at the DB level. We don't currently prevent that — see ADR-0001."

## Flagged ambiguities

- "Sync" used to mean both **Realtime channel** transport and **Cloud sync** logic. Resolved: these are distinct modules.
- "Lane" used to mean both **Lane** (row within a Team) and **Staging** (per-Team row for Tasks without a Lane). Resolved: Staging is its own concept.
