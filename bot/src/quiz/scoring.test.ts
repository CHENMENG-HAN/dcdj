import { describe, expect, it } from "vitest";
import { FULL_SCORE_MS, MAX_POINTS, MIN_POINTS, scoreAnswer, speedPoints, streakMultiplier } from "./scoring.js";

describe("quiz scoring", () => {
  it("gives full points in the latency window, then falls linearly to the minimum at the deadline", () => {
    expect(speedPoints(0, 15_000)).toBe(MAX_POINTS);
    expect(speedPoints(FULL_SCORE_MS, 15_000)).toBe(MAX_POINTS);
    expect(speedPoints(15_000, 15_000)).toBe(MIN_POINTS);
    expect(speedPoints(8_250, 15_000)).toBe(750); // halfway through the falling part
    expect(speedPoints(20_000, 15_000)).toBe(MIN_POINTS); // a late answer never goes below the minimum
  });

  it("does not divide by zero when the window is not longer than the full-score window", () => {
    expect(speedPoints(1_000, 1_000)).toBe(MAX_POINTS);
  });

  it("adds 10% per correct answer in a row before, up to 50%", () => {
    expect(streakMultiplier(0)).toBe(1);
    expect(streakMultiplier(1)).toBeCloseTo(1.1);
    expect(streakMultiplier(5)).toBeCloseTo(1.5);
    expect(streakMultiplier(9)).toBeCloseTo(1.5);
    expect(streakMultiplier(-1)).toBe(1);
  });

  it("scores a correct answer with its streak and resets the streak on a wrong one", () => {
    expect(scoreAnswer({ correct: true, answerMs: 500, windowMs: 15_000, streak: 0 })).toEqual({ points: 1000, streak: 1 });
    expect(scoreAnswer({ correct: true, answerMs: 500, windowMs: 15_000, streak: 2 })).toEqual({ points: 1200, streak: 3 });
    expect(scoreAnswer({ correct: false, answerMs: 500, windowMs: 15_000, streak: 4 })).toEqual({ points: 0, streak: 0 });
  });

  it("applies M25b power-ups", () => {
    expect(scoreAnswer({ correct: true, answerMs: 500, windowMs: 15_000, streak: 0, powerup: "double" })).toEqual({ points: 2000, streak: 1 });
    expect(scoreAnswer({ correct: false, answerMs: 500, windowMs: 15_000, streak: 3, powerup: "double" })).toEqual({ points: -500, streak: 0 });
    expect(scoreAnswer({ correct: true, answerMs: 500, windowMs: 15_000, streak: 0, powerup: "eliminate" })).toEqual({ points: 500, streak: 1 });
    expect(scoreAnswer({ correct: false, answerMs: 500, windowMs: 15_000, streak: 3, powerup: "shield" })).toEqual({ points: 0, streak: 3 });
  });
});
