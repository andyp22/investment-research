import { describe, expect, it } from "vitest";
import {
  DEFAULT_SAFETY_MARGIN_MS,
  ONE_DAY_MS,
  ONE_HOUR_MS,
  msUntilNextRequest,
} from "./request-throttle";
import {
  canFetchSymbol,
  classifyFetchOutcome,
  currentFetchMonth,
  symbolBudget,
  symbolsCountedInMonth,
  type FetchStateEntry,
  TIINGO_SYMBOL_CAP,
} from "./symbol-budget";

const ONE_MINUTE_MS = 60_000;
const nowMs = Date.UTC(2026, 11, 2, 22, 0, 0);

/** Evenly spaced request times, the newest at `newestAgoMs` before now. */
const spacedTimes = (count: number, oldestAgoMs: number, newestAgoMs: number) =>
  Array.from(
    { length: count },
    (_unused, requestIndex) =>
      nowMs -
      oldestAgoMs +
      (requestIndex * (oldestAgoMs - newestAgoMs)) / Math.max(1, count - 1),
  );

describe("msUntilNextRequest", () => {
  it("allows a request with no history", () => {
    expect(msUntilNextRequest([], nowMs)).toBe(0);
  });

  it("allows a request at 49 requests in the last hour", () => {
    const times = spacedTimes(49, 50 * ONE_MINUTE_MS, ONE_MINUTE_MS);
    expect(msUntilNextRequest(times, nowMs)).toBe(0);
  });

  it("waits until the oldest request leaves the hour window at 50 requests", () => {
    const times = spacedTimes(50, 10 * ONE_MINUTE_MS, ONE_MINUTE_MS);
    expect(msUntilNextRequest(times, nowMs)).toBe(
      50 * ONE_MINUTE_MS + DEFAULT_SAFETY_MARGIN_MS,
    );
  });

  it("uses the safety margin passed in", () => {
    const times = spacedTimes(50, 10 * ONE_MINUTE_MS, ONE_MINUTE_MS);
    expect(msUntilNextRequest(times, nowMs, undefined, 0)).toBe(
      50 * ONE_MINUTE_MS,
    );
  });

  it("does not count a request exactly one hour old", () => {
    const times = [
      nowMs - ONE_HOUR_MS,
      ...spacedTimes(49, 30 * ONE_MINUTE_MS, ONE_MINUTE_MS),
    ];
    expect(msUntilNextRequest(times, nowMs)).toBe(0);
  });

  it("waits for a later request to leave the window when the history is over the limit", () => {
    const times = spacedTimes(52, 10 * ONE_MINUTE_MS, ONE_MINUTE_MS);
    const sorted = [...times].sort((first, second) => first - second);
    const expectedMs =
      sorted[2]! + ONE_HOUR_MS - nowMs + DEFAULT_SAFETY_MARGIN_MS;
    expect(msUntilNextRequest(times, nowMs)).toBeCloseTo(expectedMs, 3);
  });

  it("applies the daily limit", () => {
    const oldestAgoMs = 23 * ONE_HOUR_MS;
    const times = spacedTimes(1000, oldestAgoMs, 82_800);
    expect(msUntilNextRequest(times, nowMs)).toBeCloseTo(
      ONE_DAY_MS - oldestAgoMs + DEFAULT_SAFETY_MARGIN_MS,
      3,
    );
  });

  it("gives the same answer for unsorted history", () => {
    const times = spacedTimes(50, 10 * ONE_MINUTE_MS, ONE_MINUTE_MS);
    expect(msUntilNextRequest([...times].reverse(), nowMs)).toBe(
      msUntilNextRequest(times, nowMs),
    );
  });
});

describe("classifyFetchOutcome", () => {
  it("counts a 200 with rows", () => {
    expect(classifyFetchOutcome(200, 5000)).toEqual({
      outcome: "ok",
      countsTowardCap: true,
    });
  });

  it("counts an empty 200", () => {
    expect(classifyFetchOutcome(200, 0)).toEqual({
      outcome: "empty",
      countsTowardCap: true,
    });
  });

  it("does not count 404, 429 or 401", () => {
    expect(classifyFetchOutcome(404, 0).countsTowardCap).toBe(false);
    expect(classifyFetchOutcome(429, 0).countsTowardCap).toBe(false);
    expect(classifyFetchOutcome(401, 0).countsTowardCap).toBe(false);
    expect(classifyFetchOutcome(404, 0).outcome).toBe("not_found");
    expect(classifyFetchOutcome(429, 0).outcome).toBe("rate_limited");
    expect(classifyFetchOutcome(401, 0).outcome).toBe("auth_error");
  });

  it("does not count a 403 either: it is an auth error like a 401", () => {
    expect(classifyFetchOutcome(403, 0)).toEqual({ outcome: "auth_error", countsTowardCap: false });
    expect(classifyFetchOutcome(401, 0)).toEqual({ outcome: "auth_error", countsTowardCap: false });
  });

  it("counts unknown failures, to stay on the safe side", () => {
    expect(classifyFetchOutcome(500, 0)).toEqual({
      outcome: "error",
      countsTowardCap: true,
    });
    expect(classifyFetchOutcome(0, 0).countsTowardCap).toBe(true);
  });
});

describe("symbol budget", () => {
  const entry = (
    symbol: string,
    fetchMonth: string,
    countsTowardCap = true,
  ): FetchStateEntry => ({ symbol, fetchMonth, countsTowardCap });

  const entries = [
    entry("AAPL", "2026-12"),
    entry("aapl", "2026-12"),
    entry("REMOVED", "2026-12"),
    entry("NOPE", "2026-12", false),
    entry("OLD", "2026-11"),
  ];

  it("formats the UTC calendar month", () => {
    expect(currentFetchMonth(new Date("2026-12-02T23:30:00Z"))).toBe("2026-12");
    expect(currentFetchMonth(new Date("2026-12-31T23:59:59Z"))).toBe("2026-12");
    expect(currentFetchMonth(new Date("2027-01-01T00:00:00Z"))).toBe("2027-01");
  });

  it("counts each symbol once, ignores other months and non-counting rows", () => {
    expect([...symbolsCountedInMonth(entries, "2026-12")].sort()).toEqual([
      "AAPL",
      "REMOVED",
    ]);
  });

  it("reports the remaining budget", () => {
    expect(symbolBudget(entries, "2026-12", 5)).toEqual({
      counted: 2,
      cap: 5,
      remaining: 3,
    });
  });

  it("never reports a negative remaining budget when the month is already over the cap", () => {
    expect(symbolBudget(entries, "2026-12", 1)).toEqual({ counted: 2, cap: 1, remaining: 0 });
  });

  it("defaults to the Tiingo cap of 500 symbols a month", () => {
    expect(TIINGO_SYMBOL_CAP).toBe(500);
    const many = Array.from({ length: 499 }, (_, index) => entry(`S${index}`, "2026-12"));
    expect(symbolBudget(many, "2026-12")).toEqual({ counted: 499, cap: 500, remaining: 1 });
    expect(canFetchSymbol("NEW", many, "2026-12")).toBe(true);
    const full = [...many, entry("S499", "2026-12")];
    expect(symbolBudget(full, "2026-12").remaining).toBe(0);
    expect(canFetchSymbol("NEW", full, "2026-12")).toBe(false);
    expect(canFetchSymbol("S0", full, "2026-12")).toBe(true);
  });

  it("allows a symbol that already counts, even at the cap", () => {
    expect(canFetchSymbol("AAPL", entries, "2026-12", 2)).toBe(true);
    expect(canFetchSymbol("removed", entries, "2026-12", 2)).toBe(true);
  });

  it("blocks a new symbol at the cap, and allows one below it", () => {
    expect(canFetchSymbol("MSFT", entries, "2026-12", 2)).toBe(false);
    expect(canFetchSymbol("MSFT", entries, "2026-12", 3)).toBe(true);
  });

  it("starts a new month with an empty budget", () => {
    expect(symbolBudget(entries, "2027-01", 5).counted).toBe(0);
  });
});
