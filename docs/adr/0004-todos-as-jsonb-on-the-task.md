# Todos are stored as JSONB on the Task

Todos live in a `todos` JSONB array on `tasks` (and `personal_tasks`), not in a table of their own. They are always read and shown together with their Task, so they follow the paths a Task already takes: Cloud sync, undo/redo, the activity log, local storage, JSON export and the RLS of the Task, without new policies or realtime subscriptions.

The price is the same as in [ADR-0001](0001-no-occ-on-concurrent-edits.md): the last writer wins for the whole list of a Task. If two users change different Todos of one Task at nearly the same time, one change is lost. The database cannot query or constrain single Todos; it only checks that the value is an array.

The My tasks overview writes only the changed columns of a Task, so it does not overwrite other fields edited elsewhere.

**Trigger to revisit:** a reported lost Todo from concurrent edits, or features that need single Todos in the database (assignees, reminders, notifications).
