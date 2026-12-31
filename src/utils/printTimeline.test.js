import { describe, it, expect } from 'vitest';
import { barGeometry, periodColumns, timelineRange, todayPosition, weekColumns } from './printTimeline';
import { toDateKey } from './dateUtils';

const task = (year, month, day, duration = 1) => ({ startDate: new Date(year, month - 1, day).toISOString(), duration });

describe('timelineRange', () => {
  it('should_run_from_the_earliest_monday_to_the_end_of_the_latest_task', () => {
    const range = timelineRange([task(2026, 11, 16, 3), task(2026, 11, 4, 1)]);

    expect(toDateKey(range.start)).toBe('2026-11-02');
    expect(range.weeks).toBe(5);
    expect(toDateKey(range.end)).toBe('2026-12-06');
  });

  // Both DST changes of Europe and America fall into the range
  it('should_count_whole_weeks_across_dst_changes', () => {
    const tasks = [task(2027, 3, 1, 1), task(2027, 4, 5, 2), task(2027, 11, 8, 1)];
    const range = timelineRange(tasks);

    expect(range.weeks).toBe(37);
    expect(barGeometry(tasks[1], range)).toEqual({ left: (5 / 37) * 100, width: (2 / 37) * 100 });
    expect(barGeometry(tasks[2], range).left).toBe((36 / 37) * 100);
  });
});

describe('weekColumns', () => {
  it('should_number_week_53_before_week_1_over_new_year_2027', () => {
    const range = timelineRange([task(2026, 12, 21, 4)]);

    expect(weekColumns(range).map(column => column.number)).toEqual([52, 53, 1, 2]);
  });

  it('should_label_only_every_nth_week_of_a_long_range', () => {
    const columns = weekColumns(timelineRange([task(2026, 1, 5, 70)]));

    expect(columns.slice(0, 3).map(column => column.index)).toEqual([0, 2, 4]);
    expect(columns).toHaveLength(35);
    expect(columns.every(column => column.labelled)).toBe(true);
  });

  it('should_leave_out_the_number_of_a_cut_off_last_group', () => {
    const columns = weekColumns(timelineRange([task(2026, 1, 5, 201)]));

    expect(columns.at(-1)).toMatchObject({ span: 1, labelled: false });
    expect(columns.reduce((sum, column) => sum + column.span, 0)).toBe(201);
  });
});

describe('periodColumns', () => {
  it('should_group_weeks_by_the_month_of_their_monday_and_shorten_narrow_headings', () => {
    const columns = periodColumns(timelineRange([task(2026, 11, 30, 1), task(2026, 12, 7, 59)]));

    expect(columns[0]).toMatchObject({ unit: 'month', span: 1, label: 'none' });
    expect(columns[1]).toMatchObject({ span: 4, label: 'long' });
    expect(columns.reduce((sum, column) => sum + column.span, 0)).toBe(60);
  });

  it('should_switch_to_years_when_months_get_too_narrow', () => {
    const columns = periodColumns(timelineRange([task(2026, 1, 5, 156)]));

    expect(columns.map(column => [column.unit, column.date.getFullYear()]))
      .toEqual([['year', 2026], ['year', 2027], ['year', 2028], ['year', 2029]].slice(0, columns.length));
  });
});

describe('todayPosition', () => {
  const range = timelineRange([task(2026, 12, 28, 2)]);

  it('should_return_the_middle_of_the_day', () => {
    expect(todayPosition(range, new Date(2026, 11, 28, 23, 0))).toBe((0.5 / 14) * 100);
    expect(todayPosition(range, new Date(2027, 0, 10))).toBe((13.5 / 14) * 100);
  });

  it('should_return_null_outside_the_range', () => {
    expect(todayPosition(range, new Date(2026, 11, 27))).toBeNull();
    expect(todayPosition(range, new Date(2027, 0, 11))).toBeNull();
  });
});
