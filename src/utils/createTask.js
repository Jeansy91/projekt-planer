/** A new Task: an id and the empty values of the optional fields, overridable by `fields`. */
export const createTask = (fields) => ({
  id: crypto.randomUUID(),
  teamId: null,
  laneId: null,
  notes: '',
  todos: [],
  dueDate: null,
  done: false,
  milestone: false,
  dependsOn: [],
  ...fields,
});
