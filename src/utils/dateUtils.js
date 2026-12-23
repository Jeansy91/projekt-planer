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

export const dateLocale = (language) => (language === 'en' ? 'en-GB' : 'de-DE');
