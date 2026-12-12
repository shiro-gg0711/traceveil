import { describe, expect, it } from 'vitest';
import {
  fitBaseUnit,
  fitScaleRatio,
  isOnGrid,
  median,
  onGridRatio,
  weightedMedian,
  weightedMode,
} from '../src/core/stats.js';

describe('stats', () => {
  it('median / weighted median / weighted mode', () => {
    expect(median([])).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(
      weightedMedian([
        { value: 1, weight: 1 },
        { value: 10, weight: 5 },
      ]),
    ).toBe(10);
    expect(
      weightedMode([
        { value: 14, weight: 3 },
        { value: 16, weight: 3 },
        { value: 16, weight: 1 },
      ]),
    ).toBe(16);
  });

  it('on-grid tests with 0.5px tolerance', () => {
    expect(isOnGrid(16, 8)).toBe(true);
    expect(isOnGrid(15.6, 8)).toBe(true);
    expect(isOnGrid(12, 8)).toBe(false);
    expect(onGridRatio([8, 16, 12, 24], 8)).toBe(0.75);
  });

  it('fits the base unit: prefers 8, then 4, then 6/5', () => {
    expect(fitBaseUnit([8, 16, 24, 32, 48, 96])).toBe(8);
    expect(fitBaseUnit([4, 12, 20, 8, 16])).toBe(4);
    expect(fitBaseUnit([6, 12, 18, 30, 42])).toBe(6);
    expect(fitBaseUnit([1, 2])).toBe(8); // only hairlines → default
  });

  it('fits the scale ratio as the geometric mean of steps', () => {
    expect(fitScaleRatio([16, 20, 25])).toBeCloseTo(1.25, 5);
    expect(fitScaleRatio([16])).toBe(1);
  });
});
