// Offline app regression: node tests/ticker-rename.cjs
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const origin = "http://stockscope.test";
const oldIssuer = { exchange: "NSE", symbol: "MAHSCOOTER", company: "Maharashtra Scooters Limited" };
const newIssuer = { exchange: "NSE", symbol: "BAJAJNIV", company: "Bajaj Nivesh Limited" };
const bseIssuer = { ...oldIssuer, exchange: "BSE", company: "BSE test company" };
const oldLink = origin + "/#company=NSE:MAHSCOOTER";
const watchKey = "quarterwatch-watchlist-v1";
const notice = { publishedAt: "2026-12-02T12:00:00Z", type: "Announcement", headline: "Symbol change notice", url: "https://example.invalid/rename.pdf" };
const historical = { ...notice, headline: "Earlier NSE filing", url: "https://example.invalid/earlier.pdf" };
const news = [{ ...oldIssuer, ...notice }, { ...newIssuer, ...notice }, { ...oldIssuer, ...historical }, { ...bseIssuer, ...notice }];
const financials = [{ ...newIssuer, quarter: "Q3 FY25", periodEnded: "2024-12-31", revenue: 100, profitLoss: 25, previousProfitLoss: 20 }];
const results = [{ ...oldIssuer, date: "2026-12-18", quarter: "Q3 FY27", status: "confirmed" }];

const source = readFileSync(path.join(root, "app.js"), "utf8");
const html = readFileSync(path.join(root, "index.html"), "utf8");
assert.match(html, /<script src="app\.js\?v=mobile-charts-2"><\/script>/);
const mainIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));

function startApp(storage, initialUrl) {
  const elements = new Map();
  function element(id) {
    if (!mainIds.has(id)) return null;
    if (!elements.has(id)) {
      const handlers = new Map();
      elements.set(id, {
        value: "", textContent: "", innerHTML: "", hidden: false,
        classList: { add() {}, remove() {}, toggle() {} },
        addEventListener(name, fn) { handlers.set(name, fn); },
        click() { handlers.get("click")?.(); },
        input(value) { this.value = value; handlers.get("input")?.(); },
        setAttribute() {},
      });
    }
    return elements.get(id);
  }
  const location = new URL(initialUrl);
  const quotes = [];
  const feeds = {
    "/api/auth/session": { authenticated: true, user: { username: "demo" } },
    "/data/results.json": results,
    "/data/news.json": news,
    "/data/financials.json": financials,
    "/api/results-verification": { levels: {}, recentJobs: [] },
    "/data/watch-predictions.json": { today: [], tomorrow: [] },
    "/data/market-overview.json": { instruments: [], components: {} },
  };
  const context = vm.createContext({
    document: { getElementById: element, querySelectorAll: () => [] },
    window: { addEventListener() {}, scrollTo() {} },
    location, history: { replaceState(_state, _title, hash) { location.hash = hash; } },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    URL, URLSearchParams, AbortController, setTimeout: () => 0, clearTimeout() {},
    fetch: async target => {
      const url = new URL(target, origin);
      assert.equal(url.origin, origin, "Unexpected external request");
      if (url.pathname === "/api/company-profile") quotes.push(url.searchParams.get("symbol"));
      let data = feeds[url.pathname];
      if (url.pathname === "/api/company-profile" || url.pathname === "/api/company-fundamentals") data = {};
      if (url.pathname === "/api/company-news") data = { symbol: url.searchParams.get("symbol"), stories: [] };
      return { ok: true, headers: { get: () => "application/json" }, json: async () => structuredClone(data ?? []) };
    }
  });
  // Capture the app's real startup promise so tests wait for the original feed and hash handling.
  const startup = source.replace(/^checkSession\(\);$/m, "globalThis.ready = checkSession();");
  assert.notEqual(startup, source);
  vm.runInContext(startup, context, { filename: "app.js" });
  return { ready: context.ready, element, location, quotes, run: expr => vm.runInContext(expr, context) };
}

async function main() {
  for (const saved of [["NSE:MAHSCOOTER", "BSE:MAHSCOOTER"], ["MAHSCOOTER", "NSE:BAJAJNIV", "BSE:MAHSCOOTER"]]) {
    const storage = new Map([[watchKey, JSON.stringify(saved)]]);
    const app = startApp(storage, oldLink);
    const { ready, element, location, quotes, run } = app;
    await ready;
    run(`stockAnalysisItems = [{ exchange: "NSE", symbol: "BAJAJNIV",
      chart: Array.from({length: 24}, (_, i) => ({
        date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0,10), close: 100+i, volume: i*100
      })) }]; renderCompanyPriceHistory();`);
    assert.match(element("companyIndicators").innerHTML, /RSI .*100.0/);
    assert.match(element("companyIndicators").innerHTML, /2,300 shares/);
    assert.match(element("companyPriceHistorySummary").textContent, /3M .*24 prices/);
    run('companyChartRange = "1D"; renderCompanyPriceHistory()');
    assert.equal(element("companyIndicators").innerHTML, "");
    run('companyChartRange = "3M"; stockAnalysisItems[0].exchange = "BSE"; renderCompanyPriceHistory()');
    assert.equal(element("companyIndicators").innerHTML, "");
    run("stockAnalysisItems = []");
    assert.equal(location.hash, "#company=NSE:BAJAJNIV");
    assert.equal(element("companyPageName").textContent, "Bajaj Nivesh Limited");
    assert.equal(element("companyWatchButton").textContent, "Remove from watchlist");
    assert.match(element("companyFinancials").innerHTML, /Revenue/);
    assert.match(element("companyStats").innerHTML, /Q3 FY25/);
    assert.equal(element("companyTimelineSummary").textContent, "2 filings shown");
    assert.equal([...element("companyTimeline").innerHTML.matchAll(/Symbol change notice/g)].length, 1);
    assert.match(element("companyTimeline").innerHTML, /Earlier NSE filing/);
    assert.match(element("companyExchangeLink").href, /symbol=BAJAJNIV$/);
    assert.deepEqual(quotes, ["BAJAJNIV"]);
    const stored = () => JSON.parse(storage.get(watchKey)).sort();
    assert.deepEqual(stored(), ["BSE:MAHSCOOTER", "NSE:BAJAJNIV"]);
    assert.equal(run('newsItems.find(item => item.headline === "Earlier NSE filing").symbol'), "MAHSCOOTER");

    for (const term of ["MAHSCOOTER", "BAJAJNIV", "Maharashtra Scooters"]) {
      element("searchInput").input(term);
      const hits = element("companySearchResults").innerHTML;
      assert.equal([...hits.matchAll(/data-search-symbol="BAJAJNIV" data-search-exchange="NSE"/g)].length, 1);
      assert.doesNotMatch(hits, /data-search-symbol="MAHSCOOTER" data-search-exchange="NSE"/);
    }
    element("searchInput").input("MAHSCOOTER");
    assert.match(element("companySearchResults").innerHTML, /data-search-symbol="MAHSCOOTER" data-search-exchange="BSE"/);
    element("companyWatchButton").click();
    assert.equal(element("companyWatchButton").textContent, "Add to watchlist");
    assert.deepEqual(stored(), ["BSE:MAHSCOOTER"]);
    element("companyWatchButton").click();
    const reloaded = startApp(storage, origin + "/#company=NSE:BAJAJNIV");
    await reloaded.ready;
    assert.equal(reloaded.element("companyWatchButton").textContent, "Remove from watchlist");
    assert.deepEqual(stored(), ["BSE:MAHSCOOTER", "NSE:BAJAJNIV"]);
    await reloaded.run("syncNews(true)");
    assert.equal(reloaded.run('newsItems.filter(item => matchesCompany(item, "BAJAJNIV", "NSE")).length'), 2);
    assert.equal(reloaded.run('newsItems.filter(item => matchesCompany(item, "MAHSCOOTER", "BSE")).length'), 1);
  }
  console.log("Passed 2 offline app scenarios: legacy watch migration, deduplication, old and new search, old links, financials, canonical quote, BSE isolation, and persistence.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
