import * as ratios from "fin-ratios";
import * as edgar from "fin-ratios/fetchers/edgar";

console.log("EDGAR fetcher exports:", Object.keys(edgar));
console.log(
  "Scoring exports:",
  Object.keys(ratios).filter((key) => /score|fairvalue|dcf|computeall/i.test(key)),
);

async function main() {
  const data = await edgar.fetchEdgarNormalized("AAPL", { numYears: 10 });
  for (const record of data) {
    console.log(record.year, record.revenue, record.netIncome, record.grossProfit);
  }
}

main().catch(console.error);
