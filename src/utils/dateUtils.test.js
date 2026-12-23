import { describe, it, expect, vi, afterEach } from 'vitest';
import { dateLocale, getCurrentWeekMonday, mondayOf, MS_PER_WEEK } from './dateUtils';

describe('mondayOf', () => {
  it.each([
    ['New Year in the last ISO week of the old year', new Date(2027, 0, 1), new Date(2026, 11, 28)],
    ['the Sunday after New Year', new Date(2027, 0, 3), new Date(2026, 11, 28)],
    ['the first Monday of 2027', new Date(2027, 0, 4), new Date(2027, 0, 4)],
    ['a Monday that belongs to ISO week 1 of the next year', new Date(2029, 11, 31), new Date(2029, 11, 31)],
    ['a midyear Wednesday with a time of day', new Date(2026, 6, 15, 17, 30), new Date(2026, 6, 13)],
    ['a midyear Sunday', new Date(2026, 6, 19, 23, 59), new Date(2026, 6, 13)],
  ])('should_return_local_midnight_monday_for_%s', (_, input, expected) => {
    expect(mondayOf(input)).toEqual(expected);
  });
});

describe('getCurrentWeekMonday', () => {
  afterEach(() => vi.useRealTimers());

  it('should_return_the_iso_timestamp_of_this_weeks_monday', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 2, 12));

    expect(getCurrentWeekMonday()).toBe(new Date(2026, 11, 28).toISOString());
  });
});

describe('MS_PER_WEEK', () => {
  it('should_be_seven_days_in_milliseconds', () => {
    expect(MS_PER_WEEK).toBe(604_800_000);
  });
});

describe('dateLocale', () => {
  it.each([['en', 'en-GB'], ['de', 'de-DE'], [undefined, 'de-DE']])('should_map_%s_to_%s', (language, locale) => {
    expect(dateLocale(language)).toBe(locale);
  });
});
