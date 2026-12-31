// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import TaskGrid from '../components/TaskGrid';
import { detectHoverTarget } from './hoverDetection';

const ROW = 36;
const GAP = 8;

// jsdom has no layout: a Gantt row is where its `top` style puts it
const rect = (el) => {
  const row = el.closest('[style*="top"]');
  const top = row ? parseFloat(row.style.top) : 0;
  return { top, bottom: top + (row ? ROW : 1000), height: row ? ROW : 1000, left: 0, right: 1000, width: 1000 };
};

describe('detectHoverTarget — Tasks outside the visible weeks', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  const task = (id, startDate) => ({ id, teamId: null, title: id, startDate, duration: 1 });
  const here = '2026-01-05T00:00:00.000Z';
  const tasks = [
    task('earlier', '2025-01-06T00:00:00.000Z'), task('a', here), task('later', '2027-01-04T00:00:00.000Z'),
    task('b', here), task('dragged', here),
  ];

  it.each([
    ['above the first visible Task', 1, 1],
    ['between two visible Tasks, above the empty row', 2, 2],
    ['between two visible Tasks, below the empty row', 3, 3],
    ['below the last visible Task', 4, 4],
  ])('should_count_their_rows_when_the_pointer_is_%s', (_, row, expected) => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () { return rect(this); });
    const { container } = render(
      <TaskGrid
        groups={[{ id: null, name: 'Unassigned' }]} tasks={tasks} viewStartDate={new Date(here)} weeksShown={10} containerWidth={1032}
        selectedTaskIds={[]} getEffectiveTasks={() => tasks} rowHeight={ROW} rowGap={GAP} canEdit={false}
      />,
    );
    // Upper quarter of the row: above its middle
    const clientY = 4 + row * (ROW + GAP) + ROW / 4;

    expect(detectHoverTarget(container, 10, clientY, ['dragged']).insertIndex).toBe(expected);
  });
});
