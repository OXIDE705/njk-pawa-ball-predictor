
require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const Parser = require("rss-parser");
const path = require("path");

const app = express();
app.set("trust proxy", 1);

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
const TEAM_FORM_CACHE_TTL = 6 * 60 * 60 * 1000;
const HISTORY_CHUNK_CACHE_TTL = 6 * 60 * 60 * 1000;

// Prevent duplicate history downloads.
let historyLoadPromise = null;

// Keep a separate cache for successfully downloaded date ranges.
const historyChunkCache = new Map();

function cached(key) {
  const item = cache.get(key);
  if (!item || Date.now() - item.time > CACHE_TTL) return null;
  return item.value;
}

function setCache(key, value) {
  cache.set(key, { time: Date.now(), value });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function footballRequest(endpoint) {
  const token = process.env.FOOTBALL_DATA_TOKEN;

  if (!token) {
    const err = new Error(
      "Football data is not configured. Check FOOTBALL_DATA_TOKEN in Render."
    );
    err.status = 503;
    throw err;
  }

  let response;

  try {
    response = await fetch(`${API_BASE}${endpoint}`, {
      headers: { "X-Auth-Token": token },
      signal: AbortSignal.timeout(20000)
    });
  } catch (error) {
    console.error("[FOOTBALL DATA NETWORK ERROR]", {
      endpoint,
      message: error.message,
      cause: error.cause?.message || null,
      code: error.cause?.code || null
    });

    const err = new Error(
      "Unable to connect to the football data provider."
    );
    err.status = 502;
    err.detail = error.cause?.code || error.message;
    throw err;
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");

    const err = new Error(
      response.status === 403
        ? "Your football-data.org plan does not allow this data."
        : response.status === 429
          ? "Football data request limit reached. Please try again later."
          : `Football data provider returned ${response.status}.`
    );

    err.status = response.status;
    err.detail = detail.slice(0, 250);
    throw err;
  }

  return response.json();
}

// HEALTH CHECK
app.get("/api/health", (req, res) => {
  res.json({
    service: "NJK Pawa Ball Predictor API",
    status: "ok",
    footballDataConfigured: Boolean(process.env.FOOTBALL_DATA_TOKEN),
    bookingCodeIntegration: "official-site handoff; no public BetPawa API verified",
    timestamp: new Date().toISOString()
  });
});

// FOOTBALL FIXTURES
app.get("/api/fixtures", async (req, res, next) => {
  try {
    const from = req.query.from || new Date().toISOString().slice(0, 10);
    const to = req.query.to ||
      new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(to)
    ) {
      return res.status(400).json({
        error: "Dates must use YYYY-MM-DD."
      });
    }

    if (from > to) {
      return res.status(400).json({
        error: "The start date must be before the end date."
      });
    }

    const key = `fixtures:${from}:${to}`;
    const old = cached(key);

    if (old) return res.json({ ...old, cached: true });

    const data = await footballRequest(
      `/matches?dateFrom=${from}&dateTo=${to}`
    );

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

    const result = {
      matches,
      count: matches.length,
      source: "football-data.org",
      cached: false
    };

    setCache(key, result);
    res.json(result);

  } catch (err) {
    next(err);
  }
});

// TEAM NEWS AND TRANSFERS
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

const TRANSFER_WORDS =
  /transfer|signing|signed|joins|joined|loan|deal|bid|contract|move|departure|exit|agreed terms/i;

const TEAM_WORDS =
  /injury|injured|fitness|squad|manager|coach|suspended|suspension|press conference|team news|returns|returning|unavailable|lineup|line-up/i;

app.get("/api/news", async (req, res, next) => {
  try {
    const type = req.query.type === "transfers" ? "transfers" : "team";
    const key = `news:${type}`;

    const old = cached(key);
    if (old) return res.json({ ...old, cached: true });

    const results = await Promise.allSettled(
      FEEDS[type].map(url => parser.parseURL(url))
    );

    let items = [];

    for (const result of results) {
      if (result.status !== "fulfilled") continue;

      const feed = result.value;

      for (const item of (feed.items || [])) {
        const title = item.title || "";
        const description = (
          item.contentSnippet || item.content || ""
        ).replace(/<[^>]*>/g, "").slice(0, 360);

        const text = `${title} ${description}`;

        if (
          type === "transfers"
            ? TRANSFER_WORDS.test(text)
            : TEAM_WORDS.test(text)
        ) {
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

    items = items
      .filter(item => {
        const key = item.title.toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) =>
        new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0)
      )
      .slice(0, 24);

    const result = {
      type,
      items,
      count: items.length,
      note: "Headlines are sourced from external publishers. Transfer reports may be rumours; check the original article."
    };

    setCache(key, result);
    res.json(result);

  } catch (err) {
    next(err);
  }
});

// BET SLIP ANALYSER
app.post("/api/slip/analyze", (req, res) => {
  const raw = typeof req.body?.slipText === "string"
    ? req.body.slipText.trim()
    : "";

  if (!raw) {
    return res.status(400).json({
      error: "Paste your loaded BetPawa selections first."
    });
  }

  if (raw.length > 12000) {
    return res.status(400).json({
      error: "Slip text is too long."
    });
  }

  const lines = raw.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const selections = [];
  const errors = [];

  lines.forEach((line, index) => {
    const parts = line.split("|").map(x => x.trim());

    if (parts.length !== 4) {
      errors.push(
        `Line ${index + 1}: use Fixture | Market | Selection | Odds`
      );
      return;
    }

    const [fixture, market, pick, oddsText] = parts;
    const odds = Number(oddsText.replace(",", "."));

    if (
      !fixture ||
      !market ||
      !pick ||
      !Number.isFinite(odds) ||
      odds <= 1 ||
      odds > 1000
    ) {
      errors.push(
        `Line ${index + 1}: check the fixture, market, selection and decimal odds.`
      );
      return;
    }

    const impliedProbability = 1 / odds;

    const risk = odds <= 1.5
      ? "Lower relative odds risk"
      : odds <= 2.5
        ? "Medium relative odds risk"
        : "Higher relative odds risk";

    selections.push({
      fixture,
      market,
      pick,
      odds,
      impliedProbability: Number((impliedProbability * 100).toFixed(1)),
      risk,
      note: "Odds-implied probability only. This is not an independently verified match prediction."
    });
  });

  if (!selections.length) {
    return res.status(400).json({
      error: "No valid selections found.",
      details: errors
    });
  }

  const combinedOdds = selections.reduce(
    (total, item) => total * item.odds,
    1
  );

  res.json({
    selections,
    selectionCount: selections.length,
    combinedOdds: Number(combinedOdds.toFixed(2)),
    combinedImpliedProbability: Number(
      ((1 / combinedOdds) * 100).toFixed(2)
    ),
    errors,
    disclaimer: "This is a mathematical reading of the odds supplied. It does not verify the BetPawa booking code, confirm current prices, or guarantee an outcome."
  });
});

// MATCH ANALYSIS ENGINE

// Wait and retry if the provider temporarily limits requests.
async function footballRequestWithRetry(endpoint, attempts = 3) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await footballRequest(endpoint);
    } catch (error) {
      if (error.status !== 429 || attempt === attempts) {
        throw error;
      }

      const waitMatch = String(error.detail || "").match(
        /Wait\s+(\d+)\s+seconds?/i
      );

      const waitSeconds = waitMatch
        ? Number(waitMatch[1])
        : 30;

      const waitMs = Math.max(waitSeconds * 1000, 5000) + 1000;

      console.log(
        `[MATCH HISTORY] Rate limit reached. Waiting ${Math.ceil(waitMs / 1000)} seconds before retry ${attempt + 1}/${attempts}.`
      );

      await sleep(waitMs);
    }
  }
}

// One shared history download for all simultaneous analysis requests.
async function getRecentCompletedMatches() {
  if (historyLoadPromise) {
    console.log("[MATCH HISTORY] Reusing active history download.");
    return historyLoadPromise;
  }

  historyLoadPromise = (async () => {
    const dateTo = new Date();
    dateTo.setUTCHours(0, 0, 0, 0);
    dateTo.setUTCDate(dateTo.getUTCDate() - 1);

    const dateFrom = new Date(dateTo);
    dateFrom.setUTCDate(dateFrom.getUTCDate() - 89);

    const allMatches = [];
    const seenIds = new Set();

    let chunkStart = new Date(dateFrom);

    while (chunkStart <= dateTo) {
      const chunkEnd = new Date(chunkStart);
      chunkEnd.setUTCDate(chunkEnd.getUTCDate() + 9);

      if (chunkEnd > dateTo) {
        chunkEnd.setTime(dateTo.getTime());
      }

      const from = chunkStart.toISOString().slice(0, 10);
      const to = chunkEnd.toISOString().slice(0, 10);
      const chunkKey = `history:${from}:${to}`;

      const savedChunk = historyChunkCache.get(chunkKey);

      let matchesForChunk;

      if (
        savedChunk &&
        Date.now() - savedChunk.time < HISTORY_CHUNK_CACHE_TTL
      ) {
        console.log(`[MATCH HISTORY] Using cached ${from} to ${to}`);
        matchesForChunk = savedChunk.matches;
      } else {
        console.log(`[MATCH HISTORY] Loading ${from} to ${to}`);

        const data = await footballRequestWithRetry(
          `/matches?dateFrom=${from}&dateTo=${to}`
        );

        matchesForChunk = (data.matches || []).filter(match =>
          match.status === "FINISHED" &&
          match.homeTeam?.id &&
          match.awayTeam?.id &&
          Number.isFinite(match.score?.fullTime?.home) &&
          Number.isFinite(match.score?.fullTime?.away)
        );

        historyChunkCache.set(chunkKey, {
          time: Date.now(),
          matches: matchesForChunk
        });

        // Keep requests spread out to reduce provider rate-limit pressure.
        await sleep(6500);
      }

      for (const match of matchesForChunk) {
        if (!seenIds.has(match.id)) {
          seenIds.add(match.id);
          allMatches.push(match);
        }
      }

      chunkStart = new Date(chunkEnd);
      chunkStart.setUTCDate(chunkStart.getUTCDate() + 1);
    }

    allMatches.sort((a, b) =>
      new Date(b.utcDate) - new Date(a.utcDate)
    );

    console.log(
      `[MATCH HISTORY] Ready: ${allMatches.length} completed matches.`
    );

    return allMatches;
  })();

  try {
    return await historyLoadPromise;
  } finally {
    historyLoadPromise = null;
  }
}

async function getTeamRecentForm(teamId) {
  const cacheKey = `team-form-${teamId}`;
  const existing = cache.get(cacheKey);

  if (
    existing &&
    Date.now() - existing.time < TEAM_FORM_CACHE_TTL
  ) {
    return existing.data;
  }

  const allMatches = await getRecentCompletedMatches();

  const matches = allMatches
    .filter(match =>
      String(match.homeTeam.id) === String(teamId) ||
      String(match.awayTeam.id) === String(teamId)
    )
    .slice(0, 10)
    .map(match => {
      const isHome =
        String(match.homeTeam.id) === String(teamId);

      return {
        goalsFor: isHome
          ? match.score.fullTime.home
          : match.score.fullTime.away,

        goalsAgainst: isHome
          ? match.score.fullTime.away
          : match.score.fullTime.home
      };
    });

  cache.set(cacheKey, {
    time: Date.now(),
    data: matches
  });

  return matches;
}

function poissonProbability(lambda, goals) {
  let factorial = 1;

  for (let i = 2; i <= goals; i++) {
    factorial *= i;
  }

  return (
    Math.exp(-lambda) * Math.pow(lambda, goals)
  ) / factorial;
}

function calculateMatchProbabilities(homeGoals, awayGoals) {
  const MAX_GOALS = 10;

  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let bttsYes = 0;

  for (let h = 0; h <= MAX_GOALS; h++) {
    for (let a = 0; a <= MAX_GOALS; a++) {
      const probability =
        poissonProbability(homeGoals, h) *
        poissonProbability(awayGoals, a);

      if (h > a) homeWin += probability;
      else if (h === a) draw += probability;
      else awayWin += probability;

      if (h + a >= 2) over15 += probability;
      if (h + a >= 3) over25 += probability;
      if (h + a >= 4) over35 += probability;

      if (h > 0 && a > 0) bttsYes += probability;
    }
  }

  return {
    homeWin,
    draw,
    awayWin,
    homeOrDraw: homeWin + draw,
    awayOrDraw: awayWin + draw,
    homeOrAway: homeWin + awayWin,
    over15,
    under15: 1 - over15,
    over25,
    under25: 1 - over25,
    over35,
    under35: 1 - over35,
    bttsYes,
    bttsNo: 1 - bttsYes
  };
}

app.post("/api/match-analysis", async (req, res) => {
  try {
    const {
      homeTeamId,
      awayTeamId,
      homeTeam,
      awayTeam
    } = req.body;

    if (
      !Number.isInteger(Number(homeTeamId)) ||
      !Number.isInteger(Number(awayTeamId)) ||
      Number(homeTeamId) === Number(awayTeamId)
    ) {
      return res.status(400).json({
        error: "Please select a valid match."
      });
    }

    const [homeForm, awayForm] = await Promise.all([
      getTeamRecentForm(Number(homeTeamId)),
      getTeamRecentForm(Number(awayTeamId))
    ]);

    if (homeForm.length < 5 || awayForm.length < 5) {
      return res.status(422).json({
        error: "Not enough recent completed match data is available for both teams. Please try another fixture.",
        homeMatches: homeForm.length,
        awayMatches: awayForm.length
      });
    }

    const average = (matches, key) =>
      matches.reduce((sum, match) => sum + match[key], 0) /
      matches.length;

    const homeScored = average(homeForm, "goalsFor");
    const homeConceded = average(homeForm, "goalsAgainst");
    const awayScored = average(awayForm, "goalsFor");
    const awayConceded = average(awayForm, "goalsAgainst");

    const expectedHomeGoals = Math.max(
      0.15,
      ((homeScored + awayConceded) / 2) * 1.08
    );

    const expectedAwayGoals = Math.max(
      0.15,
      ((awayScored + homeConceded) / 2) * 0.92
    );

    const probabilities = calculateMatchProbabilities(
      expectedHomeGoals,
      expectedAwayGoals
    );

    const predictions = Object.entries(probabilities)
      .map(([market, probability]) => ({
        market,
        probability: Math.round(probability * 1000) / 10
      }))
      .sort((a, b) => b.probability - a.probability);

    res.json({
      homeTeam,
      awayTeam,
      expectedHomeGoals: Number(expectedHomeGoals.toFixed(2)),
      expectedAwayGoals: Number(expectedAwayGoals.toFixed(2)),
      homeMatchesUsed: homeForm.length,
      awayMatchesUsed: awayForm.length,
      predictions,
      disclaimer: "Statistical estimates based on recent completed scores only. Not calibrated or guaranteed. Injuries, suspensions and bookmaker odds are not included."
    });

  } catch (error) {
    console.error("Match analysis error:", {
      message: error.message,
      status: error.status,
      detail: error.detail
    });

    res.status(error.status || 502).json({
      error: error.message || "Match analysis failed.",
      detail: error.detail || null
    });
  }
});

// CENTRAL ERROR HANDLER
app.use((err, req, res, next) => {
  console.error("[API ERROR]", {
    path: req.originalUrl,
    message: err.message,
    status: err.status || 500,
    detail: err.detail || null,
    causeMessage: err.cause?.message || null,
    causeCode: err.cause?.code || null
  });

  res.status(err.status || 500).json({
    error:
      err.status && err.status < 500
        ? err.message
        : "The service could not complete that request. Please try again later.",

    ...(process.env.NODE_ENV !== "production" && err.detail
      ? { detail: err.detail }
      : {})
  });
});

// HOMEPAGE FALLBACK
app.use((req, res, next) => {
  if (req.method !== "GET") return next();

  res.sendFile(
    path.join(__dirname, "public", "index.html"),
    err => {
      if (err) next(err);
    }
  );
});

// START SERVER
app.listen(PORT, "0.0.0.0", () => {
  console.log(`NJK Pawa Ball Predictor running on port ${PORT}`);
});
