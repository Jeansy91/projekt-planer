import { addDays, getWeekNumber, mondayOf, MS_PER_WEEK } from './dateUtils';

// Approximate width of the timeline on an A4 landscape page, in CSS pixels
export const TIMELINE_PX = 800;
const WEEK_LABEL_PX = 18;
const MONTH_LABEL_PX = 48;
const SHORT_MONTH_LABEL_PX = 24;

// Rounded, because a week with a DST change is an hour short or long
const weekIndex = (start, date) => Math.round((mondayOf(date) - start) / MS_PER_WEEK);

/** Whole weeks from the Monday of the earliest Task to the end of the latest. Needs at least one Task. */
export const timelineRange = (tasks) => {
  const start = mondayOf(new Date(Math.min(...tasks.map(task => new Date(task.startDate)))));
  const weeks = Math.max(...tasks.map(task => weekIndex(start, new Date(task.startDate)) + task.duration));
  return { start, weeks, end: addDays(start, weeks * 7 - 1) };
};

/** Position of a Task bar in percent of the timeline. */
export const barGeometry = (task, { start, weeks }) => ({
  left: (weekIndex(start, new Date(task.startDate)) / weeks) * 100,
  width: (task.duration / weeks) * 100,
});

/** Position of the middle of `today` in percent, null outside the range. */
export const todayPosition = ({ start, weeks }, today) => {
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((day - start) / (MS_PER_WEEK / 7));
  return days >= 0 && days < weeks * 7 ? ((days + 0.5) / (weeks * 7)) * 100 : null;
};

/** The weeks in groups of equal length, one week number per group, so that the labels stay legible. */
export const weekColumns = ({ start, weeks }) => {
  const every = Math.ceil((weeks * WEEK_LABEL_PX) / TIMELINE_PX);
  return Array.from({ length: Math.ceil(weeks / every) }, (_, i) => {
    const index = i * every;
    const span = Math.min(every, weeks - index);
    return {
      index,
      span,
      number: getWeekNumber(addDays(start, index * 7)),
      // A cut off last group may be too narrow for its number
      labelled: (span / weeks) * TIMELINE_PX >= WEEK_LABEL_PX * 0.75,
    };
  });
};

/**
 * Month headings over the weeks, by the month of each Monday. Over very long
 * ranges months get too narrow and years take their place. `label` says how much
 * fits into a heading: 'long', 'short' or 'none'.
 */
export const periodColumns = ({ start, weeks }) => {
  const weekPx = TIMELINE_PX / weeks;
  const unit = weekPx * 4 < SHORT_MONTH_LABEL_PX ? 'year' : 'month';
  const columns = [];
  for (let i = 0; i < weeks; i++) {
    const date = addDays(start, i * 7);
    const key = unit === 'year' ? `${date.getFullYear()}` : `${date.getFullYear()}-${date.getMonth()}`;
    const last = columns[columns.length - 1];
    if (last?.key === key) last.span++;
    else columns.push({ key, date, unit, span: 1 });
  }
  return columns.map(column => {
    const width = column.span * weekPx;
    let label = 'none';
    if (width >= MONTH_LABEL_PX) label = 'long';
    else if (width >= SHORT_MONTH_LABEL_PX) label = 'short';
    return { ...column, label };
  });
};
