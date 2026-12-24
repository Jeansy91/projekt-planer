# Undo reverts only the own change of a step

Undo and Redo used to put back the whole Project state of a step. In a shared Project that also took back what others had changed since, and Cloud sync then saved it.

A step now keeps the state before and after the own change. Undo and Redo apply only that difference, per object and field, to the current state (`utils/undoMerge.js`). If nobody else has changed anything, the result is the same as before.

A field somebody else has changed since keeps their value. Fields that belong together (Team and Lane, start date and duration) go back together or not at all. A Task, Team or Lane that others have deleted is not brought back by undoing an edit.

**Alternative considered:** recording inverse operations per action. It would need every action to describe its inverse, against ADR-0003.

**Trade-off accepted:** a step can have no visible effect if others have overwritten all of it. Restoring an entry from the History dialog still puts back a whole state, because that is what the user asks for there.
