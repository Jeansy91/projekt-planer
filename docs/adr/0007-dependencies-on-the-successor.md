# Dependencies live on the successor; conflicts are shown, not resolved

The predecessors of a Task are ids in a `depends_on` JSONB array on `tasks`, not rows of a link table. Like [Todos](0004-todos-as-jsonb-on-the-task.md) they take the paths a Task already takes: Cloud sync, undo/redo, the activity log, local storage, JSON export and the RLS of the Task.

The price: the last writer wins for the whole list of a Task, and the database neither checks that the ids exist nor forbids cycles. Ids of deleted Tasks stay in the list and are ignored when reading, so that Undo of the delete restores the link without extra work. Opening or importing a Project removes unknown ids. The picker offers no Task that would close a cycle; two users adding opposite links at the same time can still create one, which the app shows as a conflict.

The app shows a conflict but never moves a Task. Automatic rescheduling would change Tasks that the user did not touch, across Teams and Lanes and against other users' edits, and would have to fight the placement rules of Lanes and Staging.

**Trigger to revisit:** users ask for automatic rescheduling, or for other link types or lag times.
