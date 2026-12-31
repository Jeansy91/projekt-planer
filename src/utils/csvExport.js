import { toDateKey } from './dateUtils';
import { getPredecessors } from './dependencies';
import { exportSections } from './exportSections';
import { extractPlainText } from './notesUtils';
import { barEndDate, isTaskDone, progress } from './todoUtils';

const COLUMNS = ['team', 'lane', 'title', 'start', 'end', 'weeks', 'dueDate', 'status', 'todosDone', 'todosTotal', 'milestone', 'predecessors', 'notes'];

// Spreadsheet programs run a cell with such a start as a formula
const FORMULA_START = /^[=+\-@\t\r]/;

const toCell = (value, delimiter) => {
  const text = typeof value === 'string' && FORMULA_START.test(value) ? `'${value}` : String(value);
  return text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const status = (task) => {
  if (isTaskDone(task)) return 'done';
  return task.todos?.some(todo => todo.status !== 'open') ? 'in_progress' : 'open';
};

/** The Task list as CSV (RFC 4180) with a BOM, so that Excel reads it as UTF-8. */
export const buildCsv = ({ tasks, teams, t, language }) => {
  // German spreadsheet programs expect semicolons, because the comma is the decimal separator
  const delimiter = language === 'en' ? ',' : ';';
  const rows = exportSections(tasks, teams).flatMap(({ team, groups }) =>
    groups.flatMap(({ lane, tasks: groupTasks }) => groupTasks.map(task => {
      const { done, total } = progress(task.todos);
      return [
        team ? team.name : t('teams.unassigned'),
        lane?.name ?? '',
        task.title,
        toDateKey(new Date(task.startDate)),
        barEndDate(task),
        task.duration,
        task.dueDate ?? '',
        t(`todos.status.${status(task)}`),
        total ? done : '',
        total || '',
        t(task.milestone ? 'milestones.yes' : 'milestones.no'),
        getPredecessors(task, tasks).map(predecessor => predecessor.title).join(', '),
        extractPlainText(task.notes),
      ];
    })));
  const header = COLUMNS.map(column => t(`export.columns.${column}`));
  return `\uFEFF${[header, ...rows].map(row => row.map(value => toCell(value, delimiter)).join(delimiter)).join('\r\n')}\r\n`;
};
