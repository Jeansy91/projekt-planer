import { describe, it, expect, afterEach } from 'vitest';
import { BlockNoteEditor } from '@blocknote/core';
import { colors } from '../../src/utils/constants.js';
import { toDateKey, toLocalMonday } from '../../src/utils/dateUtils.js';
import { extractPlainText } from '../../src/utils/notesUtils.js';
import { barEndDate, isTaskDone } from '../../src/utils/todoUtils.js';
import { COLORS, endKey, isDone, readNotes, startKey, toNotes, toStartDate } from './format.js';

const timeZone = process.env.TZ;
afterEach(() => {
  if (timeZone === undefined) delete process.env.TZ;
  else process.env.TZ = timeZone;
});

const ZONES = [
  'Etc/GMT+12', 'Pacific/Honolulu', 'America/New_York', 'UTC', 'Europe/Berlin', 'Pacific/Auckland', 'Pacific/Kiritimati',
];
// Around New Year and the DST changes
const MONDAYS = [[2026, 0, 5], [2026, 2, 9], [2026, 2, 30], [2026, 9, 26], [2026, 10, 2], [2026, 11, 28]];
const appDate = (stored) => toDateKey(new Date(toLocalMonday(stored)));

describe('start dates', () => {
  it('are stored as the Monday of the week, and the app reads that Monday in every time zone', () => {
    const cases = [
      ['2026-01-05', '2026-01-05'], ['2026-01-07', '2026-01-05'], ['2026-01-11', '2026-01-05'],
      ['2027-01-01', '2026-12-28'], ['2026-03-29', '2026-03-23'], ['2028-02-29', '2028-02-28'],
    ];
    for (const zone of ZONES) {
      process.env.TZ = zone;
      for (const [day, monday] of cases) {
        expect(toStartDate(day)).toBe(`${monday}T00:00:00.000Z`);
        expect(appDate(toStartDate(day))).toBe(monday);
        expect(startKey(toStartDate(day))).toBe(monday);
      }
    }
  });

  it.each(ZONES)('reads what the app wrote in %s as the same Monday, whatever the zone of the server', (writer) => {
    for (const monday of MONDAYS) {
      process.env.TZ = writer;
      const stored = new Date(...monday).toISOString();
      const expected = toDateKey(new Date(...monday));
      for (const server of ZONES) {
        process.env.TZ = server;
        expect(startKey(stored)).toBe(expected);
        expect(appDate(stored)).toBe(expected);
      }
    }
  });

  it.each(ZONES)('keeps the calendar date of other values in %s', (server) => {
    process.env.TZ = server;
    expect(startKey('2026-12-30T12:00:00.000Z')).toBe('2026-12-30');
    expect(startKey('2026-12-30T00:00:00')).toBe('2026-12-30');
    expect(startKey('2026-03-01')).toBe('2026-03-01');
    expect(startKey('soon')).toBe(null);
    expect(startKey(null)).toBe(null);
  });

  it('end the bar on the day the app does', () => {
    const stored = toStartDate('2026-03-25');
    expect(endKey(startKey(stored), 3)).toBe(barEndDate({ startDate: toLocalMonday(stored), duration: 3 }));
  });
});

describe('notes', () => {
  it('are paragraph blocks the editor loads, one per line', () => {
    const stored = toNotes('first\r\n\nlast "quoted"');
    const { document } = BlockNoteEditor.create({ initialContent: JSON.parse(stored) });

    expect(document.map((block) => block.type)).toEqual(['paragraph', 'paragraph', 'paragraph']);
    expect(document.map((block) => block.content[0]?.text ?? '')).toEqual(['first', '', 'last "quoted"']);
    expect(extractPlainText(stored, '\n')).toBe('first\n\nlast "quoted"');
    expect(readNotes(stored)).toBe('first\n\nlast "quoted"');
  });

  it('are empty without text', () => {
    for (const value of ['', '  \n ', null, undefined]) expect(toNotes(value)).toBe('');
  });

  it('are read with links, tables, nested blocks and as legacy text', () => {
    const text = (value) => ({ type: 'text', text: value, styles: {} });
    const stored = JSON.stringify([
      {
        type: 'paragraph',
        content: [text('see '), { type: 'link', href: 'https://example.test', content: [text('here')] }],
        children: [{ type: 'bulletListItem', content: [text('nested')] }],
      },
      { type: 'table', content: { type: 'tableContent', rows: [{ cells: [[text('a')], [text('b')]] }] } },
    ]);
    expect(readNotes(stored)).toBe('see here\nnested\na | b');
    expect(readNotes('just text')).toBe('just text');
    expect(readNotes('')).toBe('');
  });
});

describe('colors and done', () => {
  it('are those of the app', () => {
    expect(COLORS).toEqual(colors);
    for (const task of [
      { todos: [], done: true }, { todos: [], done: false },
      { todos: [{ status: 'done' }], done: false }, { todos: [{ status: 'done' }, { status: 'open' }], done: true },
    ]) expect(isDone(task)).toBe(isTaskDone(task));
  });
});
