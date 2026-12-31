import { describe, it, expect } from 'vitest';
import { buildCsv } from './csvExport';

const t = (key) => key.split('.').pop();
const teams = [{ id: 'd', name: 'Design', viewMode: 'swimlane', lanes: [{ id: 'l', name: 'Web' }] }];
const task = (fields) => ({
  id: 'a', title: 'Task', teamId: 'd', laneId: 'l', duration: 2, startDate: new Date(2026, 11, 28).toISOString(),
  notes: '', todos: [], dueDate: null, done: false, ...fields,
});
const rows = (tasks, language = 'de') => buildCsv({ tasks, teams, t, language }).slice(1).split('\r\n');

describe('buildCsv', () => {
  it('should_start_with_a_bom_and_end_every_line_with_crlf', () => {
    const csv = buildCsv({ tasks: [task()], teams, t, language: 'de' });

    expect(csv.startsWith('\uFEFFteam;lane;title;start;end;weeks;dueDate;status;todosDone;todosTotal;milestone;predecessors;notes\r\n')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('should_write_one_row_with_local_dates_and_the_last_day_of_the_bar', () => {
    expect(rows([task()])[1]).toBe('Design;Web;Task;2026-12-28;2027-01-10;2;;open;;;no;;');
  });

  it('should_separate_with_commas_in_english', () => {
    expect(rows([task()], 'en')[1]).toBe('Design,Web,Task,2026-12-28,2027-01-10,2,,open,,,no,,');
  });

  it('should_name_the_unassigned_group_and_keep_the_explicit_due_date', () => {
    expect(rows([task({ teamId: null, laneId: null, dueDate: '2027-01-05' })])[1])
      .toBe('unassigned;;Task;2026-12-28;2027-01-10;2;2027-01-05;open;;;no;;');
  });

  it.each([
    [[{ status: 'open' }, { status: 'open' }], false, 'open;0;2'],
    [[{ status: 'in_progress' }, { status: 'open' }], false, 'in_progress;0;2'],
    [[{ status: 'done' }, { status: 'open' }], false, 'in_progress;1;2'],
    [[{ status: 'done' }, { status: 'done' }], false, 'done;2;2'],
    [[], true, 'done;;'],
  ])('should_derive_status_and_progress_from_%j', (todos, done, expected) => {
    expect(rows([task({ todos, done })])[1]).toContain(`;;${expected};no;;`);
  });

  it('should_quote_delimiters_quotes_and_line_breaks', () => {
    const [, row] = rows([task({ title: 'a;b "c"', notes: 'one\ntwo' })]);

    expect(row).toContain(';"a;b ""c""";');
    expect(row.endsWith(';"one\ntwo"')).toBe(true);
  });

  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tx'])('should_defuse_the_formula_%j', (title) => {
    expect(rows([task({ title })])[1]).toContain(`;'${title};`);
  });

  it('should_defuse_a_leading_carriage_return', () => {
    expect(rows([task({ title: '\rx' })])[1]).toContain(';"\'\rx";');
  });

  it('should_mark_milestones_and_name_the_existing_predecessors', () => {
    const tasks = [
      task({ id: 'b', title: 'First' }),
      task({ id: 'c', title: 'Second' }),
      task({ id: 'd', title: 'Launch', milestone: true, duration: 1, dependsOn: ['b', 'deleted', 'c'] }),
    ];

    expect(rows(tasks)[3]).toContain(';yes;First, Second;');
  });

  it('should_write_formatted_notes_as_plain_text', () => {
    const notes = JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: 'Hello', styles: { bold: true } }] }]);

    expect(rows([task({ notes })])[1].endsWith(';Hello')).toBe(true);
  });
});
