/**
 * Shape checks for the three SEC responses (issue 39). Pure: no DB, no network.
 *
 * They check only what the code reads and allow everything else. The point is to fail loudly when the SEC
 * changes a response, instead of storing nothing or wrong values. Callers keep the original body.
 */
import { z as zod } from "zod";
import { TRACKED_TAGS } from "./rows";

export class SecShapeError extends Error {
  constructor(url: string, detail: string) {
    super(`Unexpected SEC response from ${url}: ${detail}`);
    this.name = "SecShapeError";
  }
}

const isoDate = zod.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const factSchema = zod.looseObject({
  start: isoDate.optional(),
  end: isoDate,
  val: zod.number(),
  accn: zod.string(),
  form: zod.string(),
  filed: isoDate,
  fy: zod.number().nullish(),
  fp: zod.string().nullish(),
});

const conceptSchema = zod.looseObject({
  units: zod.record(zod.string(), zod.array(zod.unknown())),
});

const trackedConceptSchema = zod.looseObject({
  units: zod.record(zod.string(), zod.array(factSchema)),
});

/**
 * Facts are checked only under the us-gaap tags the extractor reads (every unit and form of those tags).
 * Other tags only need a `units` object, so an odd value in one of them does not fail a company.
 */
export const companyFactsSchema = zod.looseObject({
  facts: zod.looseObject({
    "us-gaap": zod
      .looseObject(
        Object.fromEntries(TRACKED_TAGS.map((tag) => [tag, trackedConceptSchema.optional()])),
      )
      .catchall(conceptSchema)
      .optional(),
  }),
});

export const tickerListSchema = zod
  .record(
    zod.string(),
    zod.looseObject({ cik_str: zod.number().int().positive(), ticker: zod.string().min(1), title: zod.string() }),
  )
  .refine((list) => Object.keys(list).length > 0, "the ticker list is empty");

export const submissionsSchema = zod.looseObject({
  name: zod.string().nullable(),
  sic: zod.union([zod.string(), zod.number()]).nullable(),
  sicDescription: zod.string().nullable(),
  exchanges: zod.array(zod.string().nullable()),
  tickers: zod.array(zod.string()),
});

/** Throws `SecShapeError` naming the first few bad paths. Returns the body itself, not a copy. */
export function assertShape<T>(schema: zod.ZodType, body: unknown, url: string): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const detail = result.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".") || "(body)"}: ${issue.message}`)
      .join("; ");
    throw new SecShapeError(url, detail);
  }
  return body as T;
}
