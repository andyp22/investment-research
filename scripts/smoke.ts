import * as ratios from "fin-ratios";
import * as edgar from "fin-ratios/fetchers/edgar";

console.log("edgar exports:", Object.keys(edgar));
console.log("scoring exports:", Object.keys(ratios).filter(k =>
  /score|fairValue|dcf/i.test(k)));