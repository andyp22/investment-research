/**
 * Peer benchmarks for the gates that depend on the business model. Pure: no DB, no network.
 * The peer group is the GICS sector; a group needs at least `minimumPeers` computable companies per metric,
 * otherwise there is no benchmark for that metric and a gate that needs it is not computable (never a silent pass).
 * The sector is the CURRENT classification (not point-in-time), and the medians come from companies in the
 * universe as of the same date, so a result depends on who else is in the universe.
 */

export const DEFAULT_MIN_PEERS = 5;

export interface PeerBenchmark {
  /** The peer group, for example "Utilities". */
  groupLabel: string;
  /** Companies with a computable value in the group (includes the company being scored). */
  count: number;
  median: number;
}

/** The benchmarks for one company's sector. A null entry means no benchmark (unknown sector or too few peers). */
export interface PeerBenchmarks {
  currentRatio: PeerBenchmark | null;
  interestCoverage: PeerBenchmark | null;
}

export const NO_PEER_BENCHMARKS: PeerBenchmarks = {
  currentRatio: null,
  interestCoverage: null,
};

/** One company's contribution to the sector benchmarks. */
export interface PeerObservation {
  sector: string | null;
  /** Null when it cannot be computed. */
  currentRatio: number | null;
  /** Null when unknown, or when interest expense is zero (there is no coverage to compare). */
  interestCoverage: number | null;
}

export interface PeerBenchmarkTable {
  currentRatio: Map<string, PeerBenchmark>;
  interestCoverage: Map<string, PeerBenchmark>;
}

export function medianOf(values: number[]): number {
  if (values.length === 0)
    throw new RangeError("medianOf needs at least one value.");
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function buildSectorBenchmarks(
  items: { sector: string | null; value: number | null }[],
  minimumPeers: number,
): Map<string, PeerBenchmark> {
  const valuesBySector = new Map<string, number[]>();
  for (const item of items) {
    if (!item.sector || item.value === null) continue;
    const values = valuesBySector.get(item.sector) ?? [];
    values.push(item.value);
    valuesBySector.set(item.sector, values);
  }
  const benchmarks = new Map<string, PeerBenchmark>();
  for (const [sector, values] of valuesBySector) {
    if (values.length >= minimumPeers) {
      benchmarks.set(sector, {
        groupLabel: sector,
        count: values.length,
        median: medianOf(values),
      });
    }
  }
  return benchmarks;
}

/** One benchmark per sector and metric that has at least `minimumPeers` computable values. */
export function buildPeerBenchmarks(
  observations: PeerObservation[],
  minimumPeers: number = DEFAULT_MIN_PEERS,
): PeerBenchmarkTable {
  return {
    currentRatio: buildSectorBenchmarks(
      observations.map((observation) => ({
        sector: observation.sector,
        value: observation.currentRatio,
      })),
      minimumPeers,
    ),
    interestCoverage: buildSectorBenchmarks(
      observations.map((observation) => ({
        sector: observation.sector,
        value: observation.interestCoverage,
      })),
      minimumPeers,
    ),
  };
}

/** The benchmarks for a company's sector; each is null when the sector is unknown or its group is too small. */
export function benchmarksForSector(
  table: PeerBenchmarkTable,
  sector: string | null,
): PeerBenchmarks {
  if (!sector) return NO_PEER_BENCHMARKS;
  return {
    currentRatio: table.currentRatio.get(sector) ?? null,
    interestCoverage: table.interestCoverage.get(sector) ?? null,
  };
}
