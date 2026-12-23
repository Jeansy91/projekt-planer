// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useCalendarData } from './useCalendarData';

// 2027-01-02 is in ISO week 53 of 2026: ISO week year and calendar year differ.
describe('useCalendarData around New Year', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 2, 12));
  });
  afterEach(() => vi.useRealTimers());

  it('should_start_the_view_one_week_before_the_current_week_on_go_to_today', () => {
    const setViewStartDate = vi.fn();
    const { result } = renderHook(() =>
      useCalendarData(new Date(2026, 0, 5).toISOString(), 12, 'de-DE', setViewStartDate));

    act(() => result.current.goToToday());

    expect(setViewStartDate).toHaveBeenCalledWith(new Date(2026, 11, 21).toISOString());
  });

  it('should_mark_the_current_week_in_the_view', () => {
    const { result } = renderHook(() =>
      useCalendarData(new Date(2026, 11, 21).toISOString(), 12, 'de-DE', vi.fn()));

    expect(result.current.currentWeekIdx).toBe(1);
  });
});
