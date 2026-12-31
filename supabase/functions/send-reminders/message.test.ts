import { describe, it, expect } from 'vitest';
import { reminderMessage, type ReminderItem, type ReminderSummary } from './message.ts';

const TODAY = '2026-02-28';
const item = (due_date: string, title = 't', project_title: string | null = 'P', parent_title: string | null = null): ReminderItem =>
  ({ title, parent_title, project_title, due_date });
const summary = (upcoming_count: number, overdue_count: number, items: ReminderItem[] = [], newly_overdue = false): ReminderSummary =>
  ({ items, upcoming_count, overdue_count, newly_overdue });
const message = (value: ReminderSummary, language: 'de' | 'en' = 'de') =>
  JSON.parse(reminderMessage(value, TODAY, language)!);

describe('reminderMessage', () => {
  it('should label the items in the given order and count the rest', () => {
    // Tomorrow is across the month boundary
    const items = [
      item(TODAY, 'Angebot schreiben', 'Projekt X'),
      item('2026-03-01', 'Todo', 'P', 'Task'),
      item('2026-02-20', 'old', null),
    ];
    expect(message(summary(2, 5, items))).toEqual({
      title: '2 Termine stehen an, 5 überfällig',
      body: 'Heute: Angebot schreiben (Projekt X)\nMorgen: Task › Todo (P)\nÜberfällig: old\nund 4 weitere',
      url: '/tasks',
    });
    expect(message(summary(2, 2, items), 'en')).toMatchObject({
      title: '2 upcoming deadlines, 2 overdue',
      body: 'Today: Angebot schreiben (Projekt X)\nTomorrow: Task › Todo (P)\nOverdue: old\nand 1 more',
    });
  });

  it.each([
    [1, 0, '1 Termin steht an', '1 upcoming deadline'],
    [2, 0, '2 Termine stehen an', '2 upcoming deadlines'],
    [1, 3, '1 Termin steht an, 3 überfällig', '1 upcoming deadline, 3 overdue'],
    [0, 1, '1 Termin überfällig', '1 overdue deadline'],
    [0, 5, '5 Termine überfällig', '5 overdue deadlines'],
  ])('should title %i upcoming and %i overdue', (upcoming, overdue, de, en) => {
    const value = summary(upcoming, overdue, [], true);
    expect(message(value).title).toBe(de);
    expect(message(value, 'en').title).toBe(en);
  });

  it('should stay silent when nothing is new', () => {
    expect(reminderMessage(summary(0, 0), TODAY, 'de')).toBeNull();
    expect(reminderMessage(summary(0, 200, [item('2025-01-01')]), TODAY, 'de')).toBeNull();
    expect(reminderMessage(summary(0, 1, [item('2026-02-27')], true), TODAY, 'de')).not.toBeNull();
  });

  it('should stay well below the payload limit for any titles', () => {
    for (const title of ['😀'.repeat(200), '"'.repeat(200), '\u0001'.repeat(200), 'ü\n'.repeat(100)]) {
      const items = Array.from({ length: 3 }, () => item(TODAY, title, title, title));
      const payload = reminderMessage(summary(3, 0, items), TODAY, 'de')!;
      expect(new TextEncoder().encode(payload).length).toBeLessThan(2000);
      // No character is cut in half
      expect(payload.isWellFormed()).toBe(true);
    }
  });
});
