const express = require("express");
const cheerio = require("cheerio");

const app = express();
const PORT = process.env.PORT || 3000;
const ORIGIN = "https://momon-ga.la";
const LISTS = ["/fanzine/", "/magazine/"];
const cache = new Map();
const TTL = 10 * 60 * 1000;

app.use(express.static("public"));

async function getHtml(url) {
  const r = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; RandomMomonLink/1.0)" },
    signal: AbortSignal.timeout(12000)
  });
  if (!r.ok) throw new Error(`momon:GA returned HTTP ${r.status}`);
  return await r.text();
}

function abs(href) {
  try {
    const u = new URL(href, ORIGIN);
    if (u.hostname !== "momon-ga.la" || !/^https?:$/.test(u.protocol)) return null;
    return u.href;
  } catch { return null; }
}

function paginationInfo($, baseUrl) {
  const candidates = [];
  $("a[href], link[rel='next'][href]").each((_, el) => {
    const href = $(el).attr("href");
    const url = abs(href);
    if (!url) return;
    const u = new URL(url);
    const pathMatch = u.pathname.match(/\/page\/(\d+)\/?$/i);
    const queryMatch = u.search.match(/[?&](page|paged)=(\d+)/i);
    if (pathMatch) candidates.push({ url, page: Number(pathMatch[1]), kind: "path" });
    else if (queryMatch) candidates.push({ url, page: Number(queryMatch[2]), kind: "query", key: queryMatch[1] });
  });
  if (!candidates.length) return { maxPage: 1, makeUrl: () => baseUrl };
  const largest = candidates.reduce((a,b) => a.page >= b.page ? a : b);
  const maxPage = Math.max(1, largest.page);
  const makeUrl = (page) => {
    const u = new URL(baseUrl);
    if (largest.kind === "path") {
      u.pathname = u.pathname.replace(/\/+$/, "") + (page === 1 ? "/" : `/page/${page}/`);
    } else {
      u.searchParams.set(largest.key, String(page));
    }
    return u.href;
  };
  return { maxPage, makeUrl };
}

function extractWorks(html) {
  const $ = cheerio.load(html);
  const works = new Map();
  $("a[href]").each((_, el) => {
    const href = abs($(el).attr("href"));
    if (!href) return;
    const u = new URL(href);
    const p = u.pathname.replace(/\/+$/, "");
    // Detail pages are single-slug paths under /fanzine/ or /magazine/,
    // excluding the category index and pagination URLs.
    if (/^\/(fanzine|magazine)\/[^/]+$/i.test(p)) {
      const title = $(el).text().replace(/\s+/g, " ").trim();
      if (title && !/もっと見る/.test(title)) works.set(p, { title, url: ORIGIN + p + "/" });
    }
  });
  return [...works.values()];
}

async function fetchWorksForRandom() {
  // Choose a category and a page number at random. If the source exposes
  // a last-page link, this samples across its complete paginated listing
  // without crawling thousands of pages or storing the copyrighted works.
  const listPath = LISTS[Math.floor(Math.random() * LISTS.length)];
  const listUrl = ORIGIN + listPath;
  const firstHtml = await getHtml(listUrl);
  const $ = cheerio.load(firstHtml);
  const { maxPage, makeUrl } = paginationInfo($, listUrl);
  const page = 1 + Math.floor(Math.random() * maxPage);
  const pageUrl = makeUrl(page);
  const html = page === 1 ? firstHtml : await getHtml(pageUrl);
  const items = extractWorks(html);
  if (!items.length) {
    throw new Error("選んだ一覧ページから作品リンクを取得できませんでした。サイト側のページ送り形式を確認する必要があります。");
  }
  const chosen = items[Math.floor(Math.random() * items.length)];
  return { ...chosen, candidateCount: items.length, sampledPage: page, totalPagesDetected: maxPage, category: listPath };
}

app.get("/api/random", async (_req, res) => {
  try {
    const chosen = await fetchWorksForRandom();
    res.json({ ...chosen, source: "momon:GA" });
  } catch (e) {
    res.status(502).json({ error: e.message, details: e.details || [] });
  }
});

app.get("/api/status", async (_req, res) => {
  try {
    const sample = await fetchWorksForRandom();
    res.json({ ok: true, sample });
  } catch (e) {
    res.status(502).json({ ok: false, error: e.message });
  }
});

app.listen(PORT, () => console.log(`Random momon:GA running on port ${PORT}`));
