import type { NumericField } from "../sec/types";

/** "not_computable" means an input was missing or unusable. It is never treated as a pass, a fail or zero. */
export type SignalStatus = "pass" | "fail" | "not_computable";

export interface ScoreSignal {
  name: string;
  status: SignalStatus;
  /** The computed ratio or amount, or null when it was not computed (or is unbounded). */
  value: number | null;
  /** Human-readable rule, e.g. "interest coverage >= 3". */
  rule: string;
  /** Why the signal has this status. */
  reason: string;
  fieldsUsed: NumericField[];
  /** Reasons to trust the value less (derived inputs, unusual signs). Never changes the status. */
  caveats?: string[];
}

export interface SignalSummary {
  passed: string[];
  failed: string[];
  notComputable: string[];
}

export function summarizeSignals(signals: ScoreSignal[]): SignalSummary {
  const summary: SignalSummary = { passed: [], failed: [], notComputable: [] };
  for (const signal of signals) {
    if (signal.status === "pass") summary.passed.push(signal.name);
    else if (signal.status === "fail") summary.failed.push(signal.name);
    else summary.notComputable.push(signal.name);
  }
  return summary;
}
