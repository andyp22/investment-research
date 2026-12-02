import { describe, expect, it } from "vitest";
import {
  NO_PEER_BENCHMARKS,
  benchmarksForSector,
  buildPeerBenchmarks,
  medianOf,
  type PeerObservation,
} from "./peers";

const observations = (
  sector: string | null,
  currentRatios: (number | null)[],
  interestCoverages: (number | null)[] = currentRatios.map(() => null),
): PeerObservation[] =>
  currentRatios.map((currentRatio, position) => ({
    sector,
    currentRatio,
    interestCoverage: interestCoverages[position] ?? null,
  }));

describe("medianOf", () => {
  it("takes the middle value, or the mean of the two middle values", () => {
    expect(medianOf([3, 1, 2])).toBe(2);
    expect(medianOf([4, 1, 3, 2])).toBe(2.5);
    expect(medianOf([0.7])).toBe(0.7);
  });

  it("refuses an empty list instead of inventing a value", () => {
    expect(() => medianOf([])).toThrow(RangeError);
  });
});

describe("buildPeerBenchmarks", () => {
  it("builds one benchmark per sector and metric with its count and median", () => {
    const table = buildPeerBenchmarks(
      [
        ...observations(
          "Utilities",
          [0.5, 0.6, 0.7, 0.8, 0.9],
          [1.5, 2, 2.5, 3, 3.5],
        ),
        ...observations("Materials", [1, 2, 3, 4, 5, 6], [4, 5, 6, 7, 8, 9]),
      ],
      5,
    );
    expect(table.currentRatio.get("Utilities")).toEqual({
      groupLabel: "Utilities",
      count: 5,
      median: 0.7,
    });
    expect(table.interestCoverage.get("Utilities")).toMatchObject({
      count: 5,
      median: 2.5,
    });
    expect(table.currentRatio.get("Materials")).toMatchObject({
      count: 6,
      median: 3.5,
    });
    expect(table.interestCoverage.get("Materials")).toMatchObject({
      count: 6,
      median: 6.5,
    });
  });

  it("counts peers per metric: a sector can have a current-ratio benchmark but no coverage benchmark", () => {
    const table = buildPeerBenchmarks(
      observations("Energy", [1, 1.1, 1.2, 1.3, 1.4], [4, 5, null, null, null]),
      5,
    );
    expect(table.currentRatio.has("Energy")).toBe(true);
    expect(table.interestCoverage.has("Energy")).toBe(false);
  });

  it("leaves out sectors with too few computable companies", () => {
    const table = buildPeerBenchmarks(
      observations("Energy", [1, 1.1, 1.2, 1.3]),
      5,
    );
    expect(table.currentRatio.size).toBe(0);
  });

  it("ignores unknown sectors and missing values, and does not count them as peers", () => {
    const table = buildPeerBenchmarks(
      [
        ...observations("Utilities", [0.5, 0.6, 0.7, 0.8, null, null]),
        ...observations(null, [1, 1, 1, 1, 1, 1]),
      ],
      5,
    );
    expect(table.currentRatio.size).toBe(0);
  });
});

describe("benchmarksForSector", () => {
  const table = buildPeerBenchmarks(
    observations("Utilities", [0.5, 0.6, 0.7, 0.8, 0.9], [1.5, 2, 2.5, 3, 3.5]),
    5,
  );

  it("finds both benchmarks for a known sector", () => {
    const benchmarks = benchmarksForSector(table, "Utilities");
    expect(benchmarks.currentRatio?.median).toBe(0.7);
    expect(benchmarks.interestCoverage?.median).toBe(2.5);
  });

  it("returns no benchmarks for an unknown, missing or too-small sector", () => {
    expect(benchmarksForSector(table, "Energy")).toEqual(NO_PEER_BENCHMARKS);
    expect(benchmarksForSector(table, null)).toEqual(NO_PEER_BENCHMARKS);
  });
});
