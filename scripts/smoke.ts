import * as ratios from "fin-ratios";
import * as edgar from "fin-ratios/fetchers/edgar";

console.log("EDGAR fetcher exports:", Object.keys(edgar));
console.log(
  "Scoring exports:",
  Object.keys(ratios).filter((k) => /score|fairvalue|dcf|computeall/i.test(k)),
);

async function main() {
  const data = await edgar.fetchEdgarNormalized("AAPL", { numYears: 10 });
  for (const r of data) {
    console.log(r.year, r.revenue, r.netIncome, r.grossProfit);
  }
}

main().catch(console.error);
