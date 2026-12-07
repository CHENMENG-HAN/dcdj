import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdleLeave } from "./idleLeave.js";

describe("IdleLeave", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("leaves after the delay", () => {
    const leave = vi.fn();
    const idle = new IdleLeave(leave, 300_000);
    idle.start("1", "idle");
    vi.advanceTimersByTime(299_999);
    expect(leave).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(leave).toHaveBeenCalledWith("1", "idle");
  });

  it("does not leave when cancelled in time", () => {
    const leave = vi.fn();
    const idle = new IdleLeave(leave, 1000);
    idle.start("1", "alone");
    idle.cancel("1", "alone");
    vi.advanceTimersByTime(5000);
    expect(leave).not.toHaveBeenCalled();
  });

  it("repeated start() calls do not extend the timer", () => {
    const leave = vi.fn();
    const idle = new IdleLeave(leave, 1000);
    idle.start("1", "idle");
    vi.advanceTimersByTime(600);
    idle.start("1", "idle");
    vi.advanceTimersByTime(400);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("leaves once even when both reasons are pending, and keeps guilds independent", () => {
    const leave = vi.fn();
    const idle = new IdleLeave(leave, 1000);
    idle.start("1", "idle");
    idle.start("1", "alone");
    idle.start("2", "idle");
    idle.cancelAll("2");
    vi.advanceTimersByTime(1000);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(leave.mock.calls[0]?.[0]).toBe("1");
  });
});
