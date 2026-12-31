# Gantt Chart

The Gantt view displays tasks as horizontal bars on a timeline. Move and resize tasks using drag & drop.

![Gantt chart with task details](../images/gantt-details.png)

## Creating tasks

There are two ways to create a new task:

- Click the **New Task** button below a team.
- Click directly in the empty Gantt area of a team – a new task is created at the clicked calendar week position.

After creation, the task is automatically selected and the detail panel opens on the right.

## Moving tasks

Drag a task bar horizontally on the timeline to shift it in time. A live preview is shown while dragging. When released, the task snaps to the nearest full calendar week.

**Note:** Tasks cannot be dragged outside the visible time range. The range is limited by the zoom setting.

## Changing duration

Resize handles (small strips) appear on the left and right edges of each bar. Drag an edge to extend or shorten the duration. The minimum duration is 1 week.

## Selecting tasks

| Action        | Result                                |
|---------------|---------------------------------------|
| Click on task | Single selection – opens detail panel |
| Ctrl+Click    | Add/remove task from multi-selection  |
| Shift+Click   | Select range between two tasks        |
| Ctrl+A        | Select all tasks in the team          |

## Deleting tasks

Select one or more tasks and press Delete (Windows) or ⌘+⌫ (Mac). A confirmation dialog will appear.

## Detail panel

Clicking a task opens the detail panel on the right with the following fields:

- **Task Name:** Free text input
- **Color:** Color picker (10 preset colors)
- **Start:** Calendar week start date
- **Duration:** Number of weeks
- **Team:** Team assignment
- **Due by:** Optional deadline. Without it, the task is due on the last day of its bar
- **Todo list:** Subtasks with status (open, in progress, done) and optional due date. Add one with Enter. Tasks without todos have a **Mark as done** button instead
- **Notes:** Multi-line text field for comments

## Milestones

Tick **Milestone** in the detail panel to mark a point in time, such as a release. A milestone takes exactly one week and is shown as a diamond in the color of the task, with its title to the right. It can be moved like any task, but not resized. A done milestone carries a check mark and a struck-through title. In lanes and in staging a long title is cut off before the next task; hover it to read it in full.

## Dependencies

A task can depend on other tasks of the project: its predecessors have to end before it starts. Add them under **Predecessors** in the detail panel. Tasks that would close a circle are not offered. The panel also lists the **Successors**; click a title to open that task.

An arrow leads from the end of each predecessor to the start of the successor. If the successor starts before the last week of a predecessor has ended, the arrow turns red and the panel says so. The app never moves tasks by itself.

Arrows are not drawn for tasks in staging or in collapsed teams, and they are hidden while you drag.

## Progress in the bars

A task with todos shows the share of done todos as the filled part of its bar, together with a count such as 1/3. Done tasks carry a check mark and a struck-through title. See also [My tasks](my-tasks.md).
