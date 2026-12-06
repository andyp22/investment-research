import { describe, expect, it } from "vitest";
import {
  buildFetchQueue,
  daysBetween,
  isCurrent,
  isLikelyDelisted,
  runStopReason,
  type QueueEntry,
} from "./price-queue";

const now = new Date("2026-12-08T03:00:00Z");
const targetDate = "2026-12-07";

function daysAgo(days: number): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

const entry = (
  symbol: string,
  newestStoredDate: string | null,
  extra: Partial<QueueEntry> = {},
): QueueEntry => ({
  symbol,
  newestStoredDate,
  lastAttemptAt: null,
  lastOutcome: null,
  ...extra,
});

describe("daysBetween", () => {
  it("counts calendar days", () => {
    expect(daysBetween("2026-12-02", "2026-12-07")).toBe(5);
    expect(daysBetween("2026-12-07", "2026-12-07")).toBe(0);
    expect(daysBetween("2026-11-30", "2026-12-01")).toBe(1);
  });
});

describe("isCurrent", () => {
  it("is true at or after the target date", () => {
    expect(isCurrent("2026-12-07", "2026-12-07")).toBe(true);
    expect(isCurrent("2026-12-08", "2026-12-07")).toBe(true);
  });

  it("is false before the target date", () => {
    expect(isCurrent("2026-12-04", "2026-12-07")).toBe(false);
  });

  it("is false when a date is unknown", () => {
    expect(isCurrent(null, "2026-12-07")).toBe(false);
    expect(isCurrent("2026-12-07", null)).toBe(false);
    expect(isCurrent(null, null)).toBe(false);
  });
});

describe("isLikelyDelisted", () => {
  const fetchedFine = { lastAttemptAt: daysAgo(1), lastOutcome: "ok" };

  it("flags a symbol that fetched fine and is 5 or more days behind", () => {
    expect(
      isLikelyDelisted(entry("AES", "2026-12-02", fetchedFine), targetDate),
    ).toBe(true);
    expect(
      isLikelyDelisted(
        entry("AES", "2026-12-02", { ...fetchedFine, lastOutcome: "empty" }),
        targetDate,
      ),
    ).toBe(true);
  });

  it("does not flag a gap of 4 days or less", () => {
    expect(
      isLikelyDelisted(entry("LATE", "2026-12-03", fetchedFine), targetDate),
    ).toBe(false);
  });

  it("does not flag when the last fetch failed", () => {
    expect(
      isLikelyDelisted(
        entry("ERR", "2026-11-20", { ...fetchedFine, lastOutcome: "error" }),
        targetDate,
      ),
    ).toBe(false);
    expect(
      isLikelyDelisted(
        entry("LIMITED", "2026-11-20", {
          ...fetchedFine,
          lastOutcome: "rate_limited",
        }),
        targetDate,
      ),
    ).toBe(false);
    expect(isLikelyDelisted(entry("UNKNOWN", "2026-11-20"), targetDate)).toBe(
      false,
    );
  });

  it("does not flag symbols with no stored bars, the benchmark, or an unknown target", () => {
    expect(isLikelyDelisted(entry("NEW", null, fetchedFine), targetDate)).toBe(
      false,
    );
    expect(
      isLikelyDelisted(entry("SPY", "2026-11-20", fetchedFine), targetDate),
    ).toBe(false);
    expect(
      isLikelyDelisted(entry("AES", "2026-12-02", fetchedFine), null),
    ).toBe(false);
  });
});

describe("buildFetchQueue", () => {
  it("puts the benchmark first, then empty series, then the stalest first", () => {
    const result = buildFetchQueue(
      [
        entry("MSFT", "2026-12-04"),
        entry("ZZZ", null),
        entry("AAPL", "2026-12-03"),
        entry("SPY", "2026-12-04"),
        entry("BBB", null),
        entry("CCC", "2026-12-03"),
      ],
      targetDate,
      now,
    );
    expect(result.queue).toEqual(["SPY", "BBB", "ZZZ", "AAPL", "CCC", "MSFT"]);
    expect(result.likelyDelisted).toEqual([]);
  });

  it("keeps the benchmark and current symbols in the queue (the job skips them in its loop)", () => {
    const result = buildFetchQueue(
      [entry("SPY", "2026-12-07"), entry("DONE", "2026-12-07")],
      targetDate,
      now,
    );
    expect(result.queue).toEqual(["SPY", "DONE"]);
  });

  it("leaves a likely delisted symbol out when it was attempted in the last 7 days", () => {
    const result = buildFetchQueue(
      [
        entry("AES", "2026-12-02", {
          lastAttemptAt: daysAgo(1),
          lastOutcome: "ok",
        }),
        entry("OK", "2026-12-04"),
      ],
      targetDate,
      now,
    );
    expect(result.queue).toEqual(["OK"]);
    expect(result.likelyDelisted).toEqual(["AES"]);
  });

  it("retries a likely delisted symbol after 7 days, and still reports it", () => {
    const result = buildFetchQueue(
      [
        entry("AES", "2026-12-02", {
          lastAttemptAt: daysAgo(8),
          lastOutcome: "ok",
        }),
      ],
      targetDate,
      now,
    );
    expect(result.queue).toEqual(["AES"]);
    expect(result.likelyDelisted).toEqual(["AES"]);
  });

  it("asks again at exactly 7 days, and not a moment earlier", () => {
    const flagged = (daysSinceAttempt: number) =>
      buildFetchQueue(
        [entry("AES", "2026-12-02", { lastAttemptAt: daysAgo(daysSinceAttempt), lastOutcome: "ok" })],
        targetDate,
        now,
      );
    expect(flagged(7).queue).toEqual(["AES"]);
    expect(flagged(6.99).queue).toEqual([]);
    expect(flagged(7.01).queue).toEqual(["AES"]);
    expect(flagged(6.99).likelyDelisted).toEqual(["AES"]);
  });

  it("asks for a likely delisted symbol that was never attempted", () => {
    const result = buildFetchQueue(
      [entry("AES", "2026-12-02", { lastAttemptAt: null, lastOutcome: "ok" })],
      targetDate,
      now,
    );
    expect(result.queue).toEqual(["AES"]);
    expect(result.likelyDelisted).toEqual(["AES"]);
  });

  it("lists likely delisted symbols in alphabetical order, whatever order they came in", () => {
    const result = buildFetchQueue(
      [
        entry("ZZZ", "2026-12-02", { lastAttemptAt: daysAgo(1), lastOutcome: "ok" }),
        entry("AES", "2026-12-02", { lastAttemptAt: daysAgo(1), lastOutcome: "ok" }),
        entry("MMM", "2026-12-02", { lastAttemptAt: daysAgo(1), lastOutcome: "ok" }),
      ],
      targetDate,
      now,
    );
    expect(result.likelyDelisted).toEqual(["AES", "MMM", "ZZZ"]);
  });

  it("flags nothing and skips nothing when the target is unknown", () => {
    const result = buildFetchQueue(
      [
        entry("AES", "2026-11-01", {
          lastAttemptAt: daysAgo(1),
          lastOutcome: "ok",
        }),
      ],
      null,
      now,
    );
    expect(result.queue).toEqual(["AES"]);
    expect(result.likelyDelisted).toEqual([]);
  });
});

describe("runStopReason", () => {
  it("stops at once on a 429", () => {
    expect(runStopReason(429, 0)).toBe("RATE_LIMITED");
  });

  it("stops on an auth error", () => {
    expect(runStopReason(401, 0)).toBe("AUTH_ERROR");
    expect(runStopReason(403, 0)).toBe("AUTH_ERROR");
  });

  it("stops after five errors in a row", () => {
    expect(runStopReason(500, 4)).toBeNull();
    expect(runStopReason(500, 5)).toBe("TOO_MANY_ERRORS");
  });

  it("continues after a 404 or a success", () => {
    expect(runStopReason(404, 0)).toBeNull();
    expect(runStopReason(200, 0)).toBeNull();
  });
});
