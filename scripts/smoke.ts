import * as ratios from "fin-ratios";
import * as edgar from "fin-ratios/fetchers/edgar";

console.log("EDGAR fetcher exports:", Object.keys(edgar));
console.log(
  "Scoring exports:",
  Object.keys(ratios).filter((k) => /score|fairvalue|dcf|computeall/i.test(k)),
);

async function main() {
  const data = await edgar.fetchEdgarFlat("AAPL");
  console.log("Years returned:", data.length);
  console.log("Newest record:", data[data.length - 1]);
}

main().catch(console.error);
