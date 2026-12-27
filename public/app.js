
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const pages = ["home","fixtures","analyzer","analysis","team-news","transfers","tracker"];
const BETPAWA_URL = "https://www.betpawa.ug/";

let analysisFixtures = [];

function showPage(name) {
  if (!pages.includes(name)) name = "home";

  $$(".page").forEach(p =>
    p.classList.toggle("active", p.id === `page-${name}`)
  );

  $$(".nav-link").forEach(b =>
    b.classList.toggle("active", b.dataset.page === name)
  );

  $("#sidebar").classList.remove("open");
  $("#overlay").classList.remove("show");
  $("#menuToggle").setAttribute("aria-expanded","false");

  window.scrollTo({top:0,behavior:"smooth"});

  if (name === "fixtures") loadFixtures();
  if (name === "analysis") loadAnalysisFixtures();
  if (name === "team-news") loadNews("team", "#teamNews");
  if (name === "transfers") loadNews("transfers", "#transferNews");
  if (name === "tracker") renderTracker();
}

$$("[data-page]").forEach(el =>
  el.addEventListener("click", e => {
    e.preventDefault();
    showPage(el.dataset.page);
  })
);

$$("[data-go]").forEach(el =>
  el.addEventListener("click", () => showPage(el.dataset.go))
);

$("#menuToggle").addEventListener("click", () => {
  const open = $("#sidebar").classList.toggle("open");
  $("#overlay").classList.toggle("show", open);
  $("#menuToggle").setAttribute("aria-expanded", String(open));
});

$("#overlay").addEventListener("click", () => showPage("home"));

const dateOnly = d => d.toISOString().slice(0,10);
const now = new Date();

$("#todayDate").textContent = now.toLocaleDateString(undefined,{
  weekday:"short",
  day:"numeric",
  month:"short",
  year:"numeric"
});

$("#dateFrom").value = dateOnly(now);
$("#dateTo").value = dateOnly(new Date(now.getTime()+7*86400000));

async function api(url, options={}) {
  const response = await fetch(url, {
    headers:{"Content-Type":"application/json"},
    ...options
  });

  const data = await response.json().catch(() => ({
    error:"Unexpected server response."
  }));

  if (!response.ok) throw new Error(data.error || "Request failed.");

  return data;
}

function safeImage(url, name) {
  if (!url) {
    return `<span class="badge-fallback">${escapeHtml((name||"?").slice(0,1))}</span>`;
  }

  return `<img src="${escapeAttr(url)}" alt="${escapeAttr(name)} badge" loading="lazy" onerror="this.style.display='none'">`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;",
    "<":"&lt;",
    ">":"&gt;",
    '"':"&quot;",
    "'":"&#39;"
  }[c]));
}

function escapeAttr(value) {
  return escapeHtml(value);
}

function fixtureMarkup(m) {
  const date = new Date(m.utcDate);

  const when = date.toLocaleString(undefined,{
    weekday:"short",
    day:"numeric",
    month:"short",
    hour:"2-digit",
    minute:"2-digit"
  });

  const score =
    m.homeScore !== null && m.awayScore !== null
      ? `${m.homeScore} - ${m.awayScore}`
      : (m.status === "IN_PLAY" ? "LIVE" : "VS");

  return `<article class="fixture-card">
    <div class="fixture-meta">
      <div class="fixture-comp">${escapeHtml(m.competition)}</div>
      ${escapeHtml(when)}<br>
      ${escapeHtml((m.status||"").replaceAll("_"," "))}
    </div>
    <div class="teams">
      <div class="team">
        ${safeImage(m.homeCrest,m.homeTeam)}
        <span>${escapeHtml(m.homeTeam)}</span>
      </div>
      <div class="team">
        ${safeImage(m.awayCrest,m.awayTeam)}
        <span>${escapeHtml(m.awayTeam)}</span>
      </div>
    </div>
    <div class="score">${escapeHtml(score)}</div>
  </article>`;
}

async function loadFixtures() {
  const target = $("#allFixtures");

  if (target) {
    target.innerHTML = `<div class="loading">Loading football fixtures…</div>`;
  }

  try {
    const from = $("#dateFrom")?.value || dateOnly(new Date());
    const to = $("#dateTo")?.value || dateOnly(new Date(Date.now()+7*86400000));

    const data = await api(
      `/api/fixtures?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    );

    const markup = data.matches.length
      ? data.matches.map(fixtureMarkup).join("")
      : `<div class="empty">No fixtures were returned for these dates. Try another date range.</div>`;

    if (target) target.innerHTML = markup;

    if ($("#homeFixtures")) {
      $("#homeFixtures").innerHTML =
        markup.slice(0,12000) || `<div class="empty">No fixtures available.</div>`;
    }

  } catch (err) {
    const msg = `<div class="empty">
      ${escapeHtml(err.message)}<br><br>
      Check that the server has a valid football-data.org token and that your plan covers the requested competitions.
    </div>`;

    if (target) target.innerHTML = msg;
    if ($("#homeFixtures")) $("#homeFixtures").innerHTML = msg;
  }
}

$("#loadFixtures").addEventListener("click", loadFixtures);


// AUTOMATIC MATCH ANALYSIS FIXTURE SELECTOR

async function loadAnalysisFixtures() {
  const select = $("#analysisFixture");
  const results = $("#analysisResults");

  if (!select) return;

  select.innerHTML = `<option value="">Loading upcoming matches...</option>`;

  if (results) {
    results.innerHTML = `<div class="loading">Loading available fixtures...</div>`;
  }

  try {
    const from = dateOnly(new Date());
    const to = dateOnly(new Date(Date.now() + 14 * 86400000));

    const data = await api(
      `/api/fixtures?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    );

    analysisFixtures = (data.matches || []).filter(match =>
      match.homeTeamId &&
      match.awayTeamId &&
      match.status !== "FINISHED" &&
      match.status !== "CANCELLED" &&
      match.status !== "POSTPONED"
    );

    if (!analysisFixtures.length) {
      select.innerHTML = `<option value="">No suitable upcoming matches available</option>`;

      if (results) {
        results.innerHTML = `<div class="empty">
          No upcoming fixtures with team IDs were found. Please try again later.
        </div>`;
      }

      return;
    }

    select.innerHTML = `
      <option value="">Choose a match to analyse</option>
      ${analysisFixtures.map(match => {
        const date = new Date(match.utcDate).toLocaleString(undefined,{
          day:"numeric",
          month:"short",
          hour:"2-digit",
          minute:"2-digit"
        });

        return `<option value="${escapeAttr(match.id)}">
          ${escapeHtml(match.homeTeam)} vs ${escapeHtml(match.awayTeam)} · ${escapeHtml(date)}
        </option>`;
      }).join("")}
    `;

    if (results) {
      results.innerHTML = `<p class="muted">
        ${analysisFixtures.length} matches available. Select one and tap Analyse match.
      </p>`;
    }

  } catch (err) {
    select.innerHTML = `<option value="">Unable to load fixtures</option>`;

    if (results) {
      results.innerHTML = `<div class="notice">${escapeHtml(err.message)}</div>`;
    }
  }
}


// RUN MATCH ANALYSIS

const analysisButton = $("#runAnalysis");

if (analysisButton) {
  analysisButton.addEventListener("click", async () => {
    const select = $("#analysisFixture");
    const target = $("#analysisResults");

    const selected = analysisFixtures.find(
      match => String(match.id) === String(select.value)
    );

    if (!selected) {
      target.innerHTML = `<div class="notice">Please select a match first.</div>`;
      return;
    }

    analysisButton.disabled = true;
    analysisButton.textContent = "Analysing match...";

    target.innerHTML = `<div class="loading">
      Reviewing recent team results and calculating probabilities...
    </div>`;

    try {
      const data = await api("/api/match-analysis", {
        method:"POST",
        body:JSON.stringify({
          homeTeamId:selected.homeTeamId,
          awayTeamId:selected.awayTeamId,
          homeTeam:selected.homeTeam,
          awayTeam:selected.awayTeam
        })
      });

      const marketNames = {
        homeWin:"Home win",
        draw:"Draw",
        awayWin:"Away win",
        homeOrDraw:"Home or draw (1X)",
        awayOrDraw:"Away or draw (X2)",
        homeOrAway:"Either team to win (12)",
        over15:"Over 1.5 goals",
        under15:"Under 1.5 goals",
        over25:"Over 2.5 goals",
        under25:"Under 2.5 goals",
        over35:"Over 3.5 goals",
        under35:"Under 3.5 goals",
        bttsYes:"Both teams to score - Yes",
        bttsNo:"Both teams to score - No"
      };

      target.innerHTML = `
        <div class="result-summary">
          <div class="result-box">
            <small>HOME EXPECTED GOALS</small>
            <strong>${data.expectedHomeGoals}</strong>
          </div>
          <div class="result-box">
            <small>AWAY EXPECTED GOALS</small>
            <strong>${data.expectedAwayGoals}</strong>
          </div>
        </div>

        <h3>Estimated market probabilities</h3>

        <p class="muted">
          Recent matches used: ${data.homeMatchesUsed} for ${escapeHtml(data.homeTeam)}
          and ${data.awayMatchesUsed} for ${escapeHtml(data.awayTeam)}.
        </p>

        ${data.predictions.map((item,index) => `
          <article class="selection-result">
            <h4>${index + 1}. ${escapeHtml(marketNames[item.market] || item.market)}</h4>
            <p>
              Estimated probability:
              <b>${Number(item.probability).toFixed(1)}%</b>
            </p>
          </article>
        `).join("")}

        <p class="disclaimer">${escapeHtml(data.disclaimer)}</p>
      `;

    } catch (err) {
      target.innerHTML = `
        <div class="notice">${escapeHtml(err.message)}</div>
        <p class="muted">
          Some competitions may not provide enough recent team-match data
          on the free football data plan.
        </p>
      `;
    } finally {
      analysisButton.disabled = false;
      analysisButton.textContent = "Analyse match";
    }
  });
}


// NEWS

async function loadNews(type, selector) {
  const target = $(selector);

  if (!target) return;

  target.innerHTML = `<div class="loading">Loading news…</div>`;

  try {
    const data = await api(`/api/news?type=${type}`);

    target.innerHTML = data.items.length
      ? data.items.map(item => `
        <article class="news-card">
          <div class="news-meta">
            ${escapeHtml(item.source)} ·
            ${item.publishedAt
              ? escapeHtml(new Date(item.publishedAt).toLocaleDateString())
              : "Date unavailable"}
          </div>
          <h3>${escapeHtml(item.title)}</h3>
          <p>${escapeHtml(item.summary || "Open the publisher's article for details.")}</p>
          ${item.url
            ? `<a href="${escapeAttr(item.url)}" target="_blank" rel="noopener noreferrer">Read original story ↗</a>`
            : ""}
        </article>
      `).join("")
      : `<div class="empty">No matching headlines were available just now. Please try again later.</div>`;

  } catch (err) {
    target.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
  }
}


// SERVER CONNECTION

async function checkHealth() {
  try {
    const data = await api("/api/health");

    $("#dataStatus").textContent =
      data.footballDataConfigured ? "Football data configured" : "Setup required";

    $("#dataStatusText").textContent =
      data.footballDataConfigured
        ? "Football data provider is configured."
        : "Add your football-data.org API token in the hosting environment.";

  } catch {
    $("#dataStatus").textContent = "Connection unavailable";
    $("#dataStatusText").textContent = "The server could not be reached.";
  }
}


// BETPAWA BOOKING CODE

function openBetpawa() {
  const code = $("#bookingCode").value.trim().toUpperCase();

  if (!code) {
    alert("Enter your BetPawa booking code first.");
    return;
  }

  const url = `${BETPAWA_URL}?bookingCode=${encodeURIComponent(code)}`;

  window.open(url, "_blank", "noopener,noreferrer");
}

$("#openBetpawa").addEventListener("click", openBetpawa);


// BET SLIP ANALYSER

$("#analyzeSlip").addEventListener("click", async () => {
  const button = $("#analyzeSlip");
  const target = $("#slipResults");

  button.disabled = true;
  button.textContent = "Analyzing…";

  target.innerHTML = `<div class="loading">
    Checking the selection format and calculating odds…
  </div>`;

  try {
    const data = await api("/api/slip/analyze", {
      method:"POST",
      body:JSON.stringify({
        slipText:$("#slipText").value
      })
    });

    target.innerHTML = `
      <div class="result-summary">
        <div class="result-box">
          <small>SELECTIONS</small>
          <strong>${data.selectionCount}</strong>
        </div>
        <div class="result-box">
          <small>COMBINED ODDS</small>
          <strong>${data.combinedOdds}</strong>
        </div>
        <div class="result-box">
          <small>ODDS-IMPLIED COMBINED CHANCE</small>
          <strong>${data.combinedImpliedProbability}%</strong>
        </div>
      </div>

      ${data.selections.map((s,i) => `
        <article class="selection-result">
          <h4>${i+1}. ${escapeHtml(s.fixture)}</h4>
          <p>${escapeHtml(s.market)} · <b>${escapeHtml(s.pick)}</b></p>
          <p>
            Odds: <b>${s.odds.toFixed(2)}</b> ·
            Implied probability: ${s.impliedProbability}%
          </p>
          <span class="risk">${escapeHtml(s.risk)}</span>
          <p>${escapeHtml(s.note)}</p>
        </article>
      `).join("")}

      ${data.errors.length
        ? `<div class="notice">Some lines were skipped:<br>${data.errors.map(escapeHtml).join("<br>")}</div>`
        : ""}

      <p class="disclaimer">${escapeHtml(data.disclaimer)}</p>
    `;

  } catch (err) {
    target.innerHTML = `<div class="notice">${escapeHtml(err.message)}</div>`;
  } finally {
    button.disabled = false;
    button.textContent = "Analyze my selections";
  }
});


// BET TRACKER

const STORAGE_KEY = "njk-pawa-tracker-v1";

function getBets() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveBets(bets) {
  localStorage.setItem(STORAGE_KEY,JSON.stringify(bets));
}

function fmtUGX(n) {
  return "UGX " + Number(n||0).toLocaleString("en-UG");
}

function renderTracker() {
  const bets = getBets();

  const settled = bets.filter(b => b.status !== "pending");

  const net = settled.reduce(
    (sum,b) => sum + (b.status === "won" ? b.stake*(b.odds-1) : -b.stake),
    0
  );

  const wins = settled.filter(b => b.status === "won").length;

  $("#trackerNet").textContent = fmtUGX(net);
  $("#trackerWin").textContent =
    (settled.length ? Math.round(wins/settled.length*100) : 0) + "%";

  $("#trackerCount").textContent = String(bets.length);

  $("#trackerList").innerHTML = bets.length
    ? bets.slice().reverse().map(b => `
      <article class="tracker-item">
        <div>
          <b>${escapeHtml(b.match)}</b>
          <p>${escapeHtml(b.selection)} · ${b.odds.toFixed(2)} · ${fmtUGX(b.stake)}</p>
          <span class="risk">${b.status.toUpperCase()}</span>
        </div>
        <div class="tracker-actions">
          ${b.status === "pending"
            ? `<button class="small-btn win" data-settle="${b.id}" data-status="won">Won</button>
               <button class="small-btn loss" data-settle="${b.id}" data-status="lost">Lost</button>`
            : `<button class="small-btn" data-settle="${b.id}" data-status="pending">Reopen</button>`}
          <button class="small-btn" data-delete="${b.id}">Delete</button>
        </div>
      </article>
    `).join("")
    : `<div class="empty">No bets recorded yet.</div>`;
}

$("#betForm").addEventListener("submit",e => {
  e.preventDefault();

  const match = $("#betMatch").value.trim();
  const selection = $("#betSelection").value.trim();
  const odds = Number($("#betOdds").value);
  const stake = Number($("#betStake").value);

  if (!match || !selection || odds <= 1 || stake <= 0) return;

  const bets = getBets();

  bets.push({
    id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),
    match,
    selection,
    odds,
    stake,
    status:"pending",
    createdAt:new Date().toISOString()
  });

  saveBets(bets);
  e.target.reset();
  renderTracker();
});

$("#trackerList").addEventListener("click",e => {
  const settle = e.target.closest("[data-settle]");
  const del = e.target.closest("[data-delete]");

  let bets = getBets();

  if (settle) {
    bets = bets.map(b =>
      b.id === settle.dataset.settle
        ? {...b,status:settle.dataset.status}
        : b
    );

    saveBets(bets);
    renderTracker();
  }

  if (del) {
    bets = bets.filter(b => b.id !== del.dataset.delete);
    saveBets(bets);
    renderTracker();
  }
});


// INITIAL WEBSITE LOAD

checkHealth();
loadFixtures();
loadNews("team","#homeNews");
