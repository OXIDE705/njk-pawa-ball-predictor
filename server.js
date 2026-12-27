require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const Parser = require("rss-parser");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const API_BASE = "https://api.football-data.org/v4";
const parser = new Parser({
  timeout: 10000,
  headers: { "User-Agent": "NJK-Pawa-Ball-Predictor/1.0" }
});

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "https:", "http:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: []
    }
  }
}));
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public"), { maxAge: "1h" }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many requests. Please wait a moment and try again." }
});
app.use("/api", apiLimiter);

const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

function cached(key) {
  const item = cache.get(key);
  if (!item || Date.now() - item.time > CACHE_TTL) return null;
  return item.value;
}
function setCache(key, value) {
  cache.set(key, { time: Date.now(), value });
}

async function footballRequest(endpoint) {
  const token = process.env.FOOTBALL_DATA_TOKEN;
  if (!token) {
    const err = new Error("Football data is not configured yet. Add FOOTBALL_DATA_TOKEN in your hosting environment.");
    err.status = 503;
    throw err;
  }
  const response = await fetch(`${API_BASE}${endpoint}`, {
    headers: { "X-Auth-Token": token },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const err = new Error(
      response.status === 403 ? "Your football-data.org plan does not allow this data." :
      response.status === 429 ? "Football data request limit reached. Please try again later." :
      `Football data provider returned ${response.status}.`
    );
    err.status = response.status;
    err.detail = detail.slice(0, 250);
    throw err;
  }
  return response.json();
}

app.get("/api/health", (req, res) => {
  res.json({
    service: "NJK Pawa Ball Predictor API",
    status: "ok",
    footballDataConfigured: Boolean(process.env.FOOTBALL_DATA_TOKEN),
    bookingCodeIntegration: "official-site handoff; no public BetPawa API verified",
    timestamp: new Date().toISOString()
  });
});

app.get("/api/fixtures", async (req, res, next) => {
  try {
    const from = req.query.from || new Date().toISOString().slice(0, 10);
    const to = req.query.to || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      return res.status(400).json({ error: "Dates must use YYYY-MM-DD." });
    }
    const key = `fixtures:${from}:${to}`;
    const old = cached(key);
    if (old) return res.json({ ...old, cached: true });
    const data = await footballRequest(`/matches?dateFrom=${from}&dateTo=${to}`);
    const matches = (data.matches || []).map(m => ({
      id: m.id,
      utcDate: m.utcDate,
      status: m.status,
      matchday: m.matchday,
      competition: m.competition?.name || "Football",
      competitionCode: m.competition?.code || "",
homeTeam: m.homeTeam?.name || "Home team",
awayTeam: m.awayTeam?.name || "Away team",
homeTeamId: m.homeTeam?.id || null,
awayTeamId: m.awayTeam?.id || null,
      homeCrest: m.homeTeam?.crest || "",
      awayCrest: m.awayTeam?.crest || "",
      homeScore: m.score?.fullTime?.home ?? null,
      awayScore: m.score?.fullTime?.away ?? null,
      venue: m.venue || ""
    }));
    const result = { matches, count: matches.length, source: "football-data.org", cached: false };
    setCache(key, result);
    res.json(result);
  } catch (err) { next(err); }
});

const FEEDS = {
  team: [
    "https://feeds.bbci.co.uk/sport/football/rss.xml",
    "https://www.skysports.com/rss/12040"
  ],
  transfers: [
    "https://feeds.bbci.co.uk/sport/football/rss.xml",
    "https://www.skysports.com/rss/11095"
  ]
};
const TRANSFER_WORDS = /transfer|signing|signed|joins|joined|loan|deal|bid|contract|move|departure|exit|agreed terms/i;
const TEAM_WORDS = /injury|injured|fitness|squad|manager|coach|suspended|suspension|press conference|team news|returns|returning|unavailable|lineup|line-up/i;

app.get("/api/news", async (req, res, next) => {
  try {
    const type = req.query.type === "transfers" ? "transfers" : "team";
    const key = `news:${type}`;
    const old = cached(key);
    if (old) return res.json({ ...old, cached: true });
    const results = await Promise.allSettled(FEEDS[type].map(url => parser.parseURL(url)));
    let items = [];
    for (const result of results) {
      if (result.status !== "fulfilled") continue;
      const feed = result.value;
      for (const item of (feed.items || [])) {
        const title = item.title || "";
        const description = (item.contentSnippet || item.content || "").replace(/<[^>]*>/g, "").slice(0, 360);
        const text = `${title} ${description}`;
        if (type === "transfers" ? TRANSFER_WORDS.test(text) : TEAM_WORDS.test(text)) {
          items.push({
            title,
            summary: description,
            url: item.link || "",
            source: feed.title || "Football news",
            publishedAt: item.isoDate || item.pubDate || null
          });
        }
      }
    }
    const seen = new Set();
    items = items.filter(item => {
      const k = item.title.toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    }).sort((a,b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0)).slice(0, 24);
    const result = { type, items, count: items.length, note: "Headlines are sourced from external publishers. Transfer reports may be rumours; check the original article." };
    setCache(key, result);
    res.json(result);
  } catch (err) { next(err); }
});

// Parses only selections supplied by the visitor. It does not claim to retrieve or verify a BetPawa code.
app.post("/api/slip/analyze", (req, res) => {
  const raw = typeof req.body?.slipText === "string" ? req.body.slipText.trim() : "";
  if (!raw) return res.status(400).json({ error: "Paste your loaded BetPawa selections first." });
  if (raw.length > 12000) return res.status(400).json({ error: "Slip text is too long." });

  const lines = raw.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const selections = [];
  const errors = [];

  lines.forEach((line, index) => {
    // Required format: Home vs Away | Market | Selection | Decimal odds
    const parts = line.split("|").map(x => x.trim());
    if (parts.length !== 4) {
      errors.push(`Line ${index + 1}: use Fixture | Market | Selection | Odds`);
      return;
    }
    const [fixture, market, pick, oddsText] = parts;
    const odds = Number(oddsText.replace(",", "."));
    if (!fixture || !market || !pick || !Number.isFinite(odds) || odds <= 1 || odds > 1000) {
      errors.push(`Line ${index + 1}: check the fixture, market, selection and decimal odds.`);
      return;
    }
    const impliedProbability = 1 / odds;
    const risk = odds <= 1.5 ? "Lower relative odds risk" : odds <= 2.5 ? "Medium relative odds risk" : "Higher relative odds risk";
    selections.push({
      fixture, market, pick, odds,
      impliedProbability: Number((impliedProbability * 100).toFixed(1)),
      risk,
      note: "Odds-implied probability only. This is not an independently verified match prediction."
    });
  });

  if (!selections.length) return res.status(400).json({ error: "No valid selections found.", details: errors });
  const combinedOdds = selections.reduce((total, item) => total * item.odds, 1);
  const combinedImplied = 1 / combinedOdds;
  res.json({
    selections,
    selectionCount: selections.length,
    combinedOdds: Number(combinedOdds.toFixed(2)),
    combinedImpliedProbability: Number((combinedImplied * 100).toFixed(2)),
    errors,
    disclaimer: "This is a mathematical reading of the odds supplied. It does not verify the BetPawa booking code, confirm current prices, or guarantee an outcome."
  });
});

app.use((err, req, res, next) => {
  console.error("[API]", err.message);
  res.status(err.status || 500).json({
    error: err.status && err.status < 500 ? err.message : "The service could not complete that request. Please try again later.",
    ...(process.env.NODE_ENV !== "production" && err.detail ? { detail: err.detail } : {})
  });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => console.log(`NJK Pawa Ball Predictor running on port ${PORT}`));
