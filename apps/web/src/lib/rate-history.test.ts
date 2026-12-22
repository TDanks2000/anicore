import { describe, expect, test } from "bun:test";

import { appendRateSample, ratePoints } from "./rate-history";

describe("rate history", () => {
  test("ignores readings that arrive too close together", () => {
    const samples = appendRateSample([], { at: 0, rate: 80 });
    expect(appendRateSample(samples, { at: 2500, rate: 90 })).toBe(samples);
  });

  test("drops readings older than the window", () => {
    const samples = appendRateSample([{ at: 0, rate: 80 }], { at: 31 * 60_000, rate: 70 });
    expect(samples).toEqual([{ at: 31 * 60_000, rate: 70 }]);
  });

  test("plots from zero and needs two readings", () => {
    expect(ratePoints([{ at: 0, rate: 50 }], 100, 40)).toBe("");
    const points = ratePoints(
      [
        { at: 0, rate: 100 },
        { at: 10_000, rate: 50 },
      ],
      100,
      40,
    );
    expect(points).toBe("0.0,1.0 100.0,20.0");
  });
});
