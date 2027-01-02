// Dates, notes and Todos as the app stores them. The runtime image has no src/,
// so these are server-side equivalents of src/utils (the tests compare them).

export const COLORS = ['rose', 'orange', 'yellow', 'lime', 'emerald', 'cyan', 'blue', 'violet', 'fuchsia', 'slate'];

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
const FIRST_MONDAY = Date.UTC(1970, 0, 5);
// Real time zones lie between UTC-12 and UTC+14
const MAX_ZONE_OFFSET = 14 * 60 * 60 * 1000;

const keyOf = (time) => new Date(time).toISOString().slice(0, 10);
const timeOfKey = (key) => Date.parse(`${key}T00:00:00.000Z`);

export const addDays = (key, days) => keyOf(timeOfKey(key) + days * DAY);

/** The Monday of the week of a 'YYYY-MM-DD'. */
export const mondayOfKey = (key) => addDays(key, -((new Date(timeOfKey(key)).getUTCDay() + 6) % 7));

/**
 * The calendar date of a stored start date, the same in every time zone of the
 * server. Rounded to a Monday as toLocalMonday does (ADR-0005); any other value
 * keeps its date.
 */
export const startKey = (value) => {
  if (typeof value !== 'string') return null;
  // Without a zone, Date.parse would take that of the server
  const time = Date.parse(/T[\d:.]+$/.test(value) ? `${value}Z` : value);
  if (Number.isNaN(time)) return null;
  const monday = Math.round((time - FIRST_MONDAY) / WEEK) * WEEK + FIRST_MONDAY;
  return keyOf(Math.abs(time - monday) <= MAX_ZONE_OFFSET ? monday : time);
};

/** The stored form of the Monday of the week of `key`. */
export const toStartDate = (key) => `${mondayOfKey(key)}T00:00:00.000Z`;

/** The number of the week a Task starts in, counted as the app does. */
export const weekOf = (key) => Math.round((timeOfKey(key) - FIRST_MONDAY) / WEEK);
export const keyOfWeek = (week) => keyOf(FIRST_MONDAY + week * WEEK);

/** The last day of a Task's bar. */
export const endKey = (start, duration) => (start === null ? null : addDays(start, duration * 7 - 1));

/** Notes as the editor loads them: one paragraph block per line. */
export const toNotes = (text) => {
  if (!text?.trim()) return '';
  return JSON.stringify(text.split(/\r\n?|\n/).map((line) => ({
    type: 'paragraph',
    content: line ? [{ type: 'text', text: line, styles: {} }] : [],
  })));
};

const parseBlocks = (notes) => {
  try {
    const blocks = JSON.parse(notes);
    return Array.isArray(blocks) ? blocks : null;
  } catch {
    return null;
  }
};

const inlineText = (content) => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(inlineText).join('');
  if (!content || typeof content !== 'object') return '';
  // Table: one line per row
  if (Array.isArray(content.rows)) {
    return content.rows.map((row) => (row.cells ?? []).map(inlineText).join(' | ')).join('\n');
  }
  // Text, or a link or table cell holding further content
  return typeof content.text === 'string' ? content.text : inlineText(content.content);
};

const blockLines = (blocks) => blocks.flatMap((block) => [
  inlineText(block?.content),
  ...blockLines(Array.isArray(block?.children) ? block.children : []),
]);

/** All text of the notes, also of links, tables and nested blocks. */
export const readNotes = (notes) => {
  if (!notes) return '';
  const blocks = parseBlocks(notes);
  return blocks ? blockLines(blocks).join('\n').trim() : notes;
};

export const todoProgress = (todos) => ({
  done: todos.filter((todo) => todo.status === 'done').length,
  total: todos.length,
});

// `done` only counts while a Task has no Todos
export const isDone = ({ todos, done }) => (todos?.length ? todos.every((todo) => todo.status === 'done') : Boolean(done));

export const toTodos = (todos, createId) => todos.map((todo) => ({
  id: createId(), title: todo.title, status: 'open', dueDate: todo.due_date ?? null,
}));
