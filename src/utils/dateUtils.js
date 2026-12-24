export const getWeekNumber = (d) => {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
};

const pad = (n) => String(n).padStart(2, '0');

// Calendar dates ('YYYY-MM-DD') are built from and read in local time, because
// toISOString / new Date('YYYY-MM-DD') work in UTC and can shift the day.
export const toDateKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const parseDateKey = (key) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
};

export const addDays = (date, days) => {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
};

export const isDateKey = (value) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && toDateKey(parseDateKey(value)) === value;

/** Monday of the week containing `date`, at local midnight. */
export const mondayOf = (date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));

/** ISO timestamp of the current week's Monday: the default start of the View. */
export const getCurrentWeekMonday = () => mondayOf(new Date()).toISOString();

export const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000;

const FIRST_MONDAY = Date.UTC(1970, 0, 5);
// Real time zones lie between UTC-12 and UTC+14
const MAX_ZONE_OFFSET = 14 * 60 * 60 * 1000;

/**
 * A stored start date is Monday 00:00 in the time zone of whoever wrote it
 * (ADR-0005). Returns that Monday at local midnight, so that everyone sees the
 * same week. Any other value is returned as it is.
 */
export const toLocalMonday = (iso) => {
  const time = typeof iso === 'string' ? Date.parse(iso) : NaN;
  const monday = Math.round((time - FIRST_MONDAY) / MS_PER_WEEK) * MS_PER_WEEK + FIRST_MONDAY;
  // Also true for NaN
  if (!(Math.abs(time - monday) <= MAX_ZONE_OFFSET)) return iso;
  const day = new Date(monday);
  return new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()).toISOString();
};

export const dateLocale = (language) => (language === 'en' ? 'en-GB' : 'de-DE');
