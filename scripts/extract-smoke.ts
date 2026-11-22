import { SecClient, getAnnualRecords } from "../src/lib/sec";

const billions = (v: number | null) =>
  v === null ? "-" : (v / 1e9).toFixed(2);

async function main() {
  const ticker = process.argv[2] ?? "JPM";
  const userAgent = process.env.SEC_USER_AGENT;
  if (!userAgent)
    throw new Error('Set SEC_USER_AGENT, e.g. "Jane Doe jane@example.com"');

  const client = new SecClient({ userAgent });
  const { entityName, records } = await getAnnualRecords(client, ticker, {
    numYears: 10,
  });

  console.log(
    `${entityName} (${ticker.toUpperCase()}): ${records.length} annual records\n`,
  );
  console.table(
    records.map((r) => ({
      periodEnd: r.periodEnd,
      revenueB: billions(r.revenue),
      grossProfitB: billions(r.grossProfit),
      ebitB: billions(r.ebit),
      netIncomeB: billions(r.netIncome),
      assetsB: billions(r.totalAssets),
      debtB: billions(r.totalDebt),
      sharesM:
        r.sharesOutstanding === null
          ? "-"
          : (r.sharesOutstanding / 1e6).toFixed(0),
      usable: r.usable,
      issues: r.issues.length,
      availableDate: r.availableDate,
    })),
  );

  for (const r of records) {
    for (const i of r.issues)
      console.log(`${r.periodEnd} [${i.level}] ${i.code}: ${i.message}`);
  }

  const newest = records[records.length - 1];
  if (newest) {
    console.log("\nProvenance for newest record:");
    console.dir(newest.provenance, { depth: 3 });
  }

  const oldest = records[0];
  if (oldest) {
    console.log(`\nProvenance for oldest record (${oldest.periodEnd}):`);
    console.table(
      Object.entries(oldest.provenance).map(([field, p]) => ({
        field,
        tags: p.tags.join("+"),
        firstFiled: p.firstFiled,
        filed: p.filed,
      })),
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
