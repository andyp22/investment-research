import { describe, expect, it } from "vitest";
import type { AnnualRecord } from "../sec/types";
import { checkEligibility } from "./eligibility";
import { makeRecord } from "./test-records";

const withIssue = (record: AnnualRecord, code: string): AnnualRecord => ({
  ...record,
  issues: [...record.issues, { level: "warn", code, message: `${code} issue` }],
});

describe("checkEligibility: the route", () => {
  it.each(["financial", "real_estate", "excluded", "unclassified", "", "Industrial"])(
    "rejects the route %j, and names it in the message",
    (route) => {
      const result = checkEligibility(route, [makeRecord()]);
      expect(result).toMatchObject({ eligible: false, reason: "NOT_INDUSTRIAL" });
      expect(!result.eligible && result.message).toContain(`"${route}"`);
    },
  );

  it("checks the route before the records", () => {
    expect(checkEligibility("financial", [])).toMatchObject({ reason: "NOT_INDUSTRIAL" });
  });
});

describe("checkEligibility: the records", () => {
  it("has no records", () => {
    expect(checkEligibility("industrial", [])).toMatchObject({
      eligible: false,
      reason: "NO_RECORDS",
    });
  });

  it("has an unusable newest record, and says which issue", () => {
    const result = checkEligibility("industrial", [makeRecord(), makeRecord({}, false, "2026-12-31")]);
    expect(result).toMatchObject({ eligible: false, reason: "NEWEST_RECORD_UNUSABLE" });
    expect(!result.eligible && result.message).toContain("MISSING_TOTAL_ASSETS");
  });

  it("has a stale newest record", () => {
    const result = checkEligibility("industrial", [
      makeRecord(),
      withIssue(makeRecord({}, true, "2026-12-31"), "STALE_SERIES"),
    ]);
    expect(result).toMatchObject({ eligible: false, reason: "STALE_DATA" });
    expect(!result.eligible && result.message).toContain("STALE_SERIES issue");
  });

  it("is not blocked by an older unusable or stale record: only the newest decides", () => {
    const older = makeRecord({}, false, "2024-12-31");
    const stale = withIssue(makeRecord({}, true, "2025-12-31"), "STALE_SERIES");
    const newest = makeRecord({}, true, "2026-12-31");
    expect(checkEligibility("industrial", [older, stale, newest]).eligible).toBe(true);
  });

  it("is not blocked by a warning on the newest record", () => {
    const newest = withIssue(makeRecord({}, true, "2026-12-31"), "SHARES_JUMP");
    expect(checkEligibility("industrial", [newest]).eligible).toBe(true);
  });
});

describe("checkEligibility: an eligible company", () => {
  it("returns the last record as the newest and keeps only usable records, in order", () => {
    const first = makeRecord({}, true, "2023-12-31");
    const broken = makeRecord({}, false, "2024-12-31");
    const third = makeRecord({}, true, "2025-12-31");
    const newest = makeRecord({}, true, "2026-12-31");
    const result = checkEligibility("industrial", [first, broken, third, newest]);
    expect(result.eligible).toBe(true);
    if (!result.eligible) return;
    expect(result.newestRecord).toBe(newest);
    expect(result.usableRecords).toEqual([first, third, newest]);
  });

  it("does not change the records it is given", () => {
    const records = [makeRecord({}, false, "2024-12-31"), makeRecord({}, true, "2025-12-31")];
    const copy = JSON.stringify(records);
    checkEligibility("industrial", records);
    expect(JSON.stringify(records)).toBe(copy);
  });
});
