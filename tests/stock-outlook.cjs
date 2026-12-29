const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../app.js"), "utf8");
const assess = vm.runInNewContext(source.slice(source.indexOf("function stockOutlook("),
  source.indexOf("function outlookPanel(")) + "\nstockOutlook");
const now = Date.UTC(2026, 11, 24);
const chart = Array.from({length: 41}, (_, i) => ({
  date: new Date(now - (40 - i) * 86400000).toISOString().slice(0, 10),
  close: 100 + i
}));
const stock = { chart, signal: "Bullish", close: 140, asOf: chart.at(-1).date };
const result = assess(stock, 0, now);
assert.equal(result.count, 8);
assert.equal(result.wins, 8);
assert.equal(result.action, "Research candidate");
assert.equal(result.median, (500 / 115 + 500 / 120) / 2);
assert.equal(assess(stock, -6, now).action, "Review downside");
assert.equal(assess({...stock, signal: "Bearish"}, 10, now).action, "Review downside");
const flat = chart.map(row => ({...row, close: 100}));
assert.equal(assess({...stock, chart: flat, close: 100}, 0, now).wins, 0);
flat[40].close = 90;
assert.equal(assess({...stock, chart: flat, close: 90}, 0, now).action, "Elevated risk");
assert.equal(assess(stock, 0, now + 8 * 86400000).count, undefined);
assert.equal(assess({...stock, chart: chart.slice(1)}, 0, now).count, undefined);
for (const close of [0, null, 500]) {
  chart[10].close = close;
  assert.equal(assess(stock, 0, now).count, undefined);
}
console.log("Stock outlook checks passed");
