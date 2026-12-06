import { describe, expect, it } from "vitest";
import { buildRecords } from "./asof";
import { appleLikeFacts } from "./fixtures";
import { factsToRows } from "./rows";
import { assessScorability } from "./scorability";

type Rec = Parameters<typeof assessScorability>[0][number];

const good = (periodEnd: string): Rec => ({
  periodEnd,
  usable: true,
  issues: [],
});

describe("assessScorability", () => {
  it("allows a company whose newest record is usable and current", () => {
    const result = assessScorability([
      good("2023-12-31"),
      good("2024-12-31"),
      good("2025-12-31"),
    ]);
    expect(result.status).toBe("ok");
    expect(result.scorable).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.usableRecords).toBe(3);
    expect(result.newestPeriodEnd).toBe("2025-12-31");
  });

  it("lists every error code of an unusable newest record, comma and space apart, and no warnings", () => {
    const result = assessScorability([
      good("2024-12-31"),
      {
        periodEnd: "2025-12-31",
        usable: false,
        issues: [
          { level: "error", code: "MISSING_TOTAL_ASSETS", message: "a" },
          { level: "warn", code: "SHARES_JUMP", message: "b" },
          { level: "error", code: "REVENUE_JUMP", message: "c" },
        ],
      },
    ]);
    expect(result.reason).toBe(
      "Newest annual record (2025-12-31) is unusable: MISSING_TOTAL_ASSETS, REVENUE_JUMP.",
    );
  });

  it("treats no records as not scorable, not as an error", () => {
    const result = assessScorability([]);
    expect(result.status).toBe("no_records");
    expect(result.scorable).toBe(false);
    expect(result.newestPeriodEnd).toBeNull();
    expect(result.usableRecords).toBe(0);
  });

  it("blocks when the newest record is unusable, and names the error", () => {
    const result = assessScorability([
      good("2023-12-31"),
      good("2024-12-31"),
      {
        periodEnd: "2025-12-31",
        usable: false,
        issues: [{ level: "error", code: "MISSING_NET_INCOME", message: "" }],
      },
    ]);
    expect(result.status).toBe("newest_unusable");
    expect(result.scorable).toBe(false);
    expect(result.reason).toContain("MISSING_NET_INCOME");
    expect(result.usableRecords).toBe(2);
  });

  it("blocks when the newest record is stale, with the reason shown to the user", () => {
    const result = assessScorability([
      good("2024-06-30"),
      {
        periodEnd: "2025-06-30",
        usable: true,
        issues: [
          {
            level: "warn",
            code: "STALE_SERIES",
            message:
              "Newest annual record ended 2025-06-30; a more recent 10-K may be missing.",
          },
        ],
      },
    ]);
    expect(result.status).toBe("stale_data");
    expect(result.scorable).toBe(false);
    expect(result.reason).toContain("Stale data");
    expect(result.reason).toContain("2025-06-30");
    expect(result.usableRecords).toBe(2);
  });

  it("looks only at the newest record: other warnings do not block", () => {
    const result = assessScorability([
      {
        periodEnd: "2024-12-31",
        usable: true,
        issues: [{ level: "warn", code: "STALE_SERIES", message: "old" }],
      },
      {
        periodEnd: "2025-12-31",
        usable: true,
        issues: [{ level: "warn", code: "TAG_SWITCH", message: "" }],
      },
    ]);
    expect(result.status).toBe("ok");
  });

  it("reports an unusable newest record before staleness", () => {
    const result = assessScorability([
      {
        periodEnd: "2025-06-30",
        usable: false,
        issues: [
          { level: "error", code: "MISSING_TOTAL_ASSETS", message: "" },
          { level: "warn", code: "STALE_SERIES", message: "" },
        ],
      },
    ]);
    expect(result.status).toBe("newest_unusable");
  });
});

describe("assessScorability with real as-of records", () => {
  const rows = factsToRows(appleLikeFacts());

  it("is scorable soon after the filings, and stale years later", () => {
    expect(
      assessScorability(buildRecords(rows, { asOf: "2021-03-01" })).status,
    ).toBe("ok");
    const later = assessScorability(buildRecords(rows, { asOf: "2026-11-21" }));
    expect(later.status).toBe("stale_data");
    expect(later.newestPeriodEnd).toBe("2020-09-26");
  });
});
