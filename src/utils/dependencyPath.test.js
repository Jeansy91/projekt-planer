import { describe, it, expect } from 'vitest';
import { arrowHead, dependencyPath } from './dependencyPath';

const path = (from, to) => dependencyPath({ from, to, rowStep: 20 });

describe('dependencyPath', () => {
  it('should_turn_just_before_a_successor_further_right', () => {
    expect(path({ x: 100, y: 10 }, { x: 200, y: 90 })).toBe('M100,10H192V90H200');
  });

  it('should_turn_behind_the_bar_for_a_successor_right_after', () => {
    expect(path({ x: 100, y: 10 }, { x: 104, y: 90 })).toBe('M100,10H96V90H104');
  });

  it('should_go_around_through_the_row_gap_when_the_successor_starts_earlier', () => {
    expect(path({ x: 100, y: 90 }, { x: 40, y: 10 })).toBe('M100,90H106V70H32V10H40');
  });

  it('should_connect_neighbors_in_one_row_straight', () => {
    expect(path({ x: 100, y: 10 }, { x: 104, y: 10 })).toBe('M100,10H104');
  });

  it('should_leave_a_milestone_below_to_spare_its_title', () => {
    expect(path({ x: 100, y: 10, diamond: 9 }, { x: 150, y: 90 })).toBe('M100,19V90H150');
  });

  it('should_leave_a_milestone_above_for_a_successor_above_that_starts_earlier', () => {
    expect(path({ x: 100, y: 90, diamond: 9 }, { x: 40, y: 10 })).toBe('M100,81V70H32V10H40');
  });

  it('should_draw_the_head_with_its_tip_at_the_start', () => {
    expect(arrowHead({ x: 50, y: 20 })).toBe('M50,20l-6,-4v8z');
  });
});
