
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const pages = ["home", "fixtures", "analyzer", "team-news", "transfers", "tracker"];
const BETPAWA_URL = "https://www.betpawa.ug/";

function showPage(name) {
  if (!pages.includes(name)) name = "home";

  $$(".page").forEach(p =>
    p.classList.toggle("active", p.id === `page-${name}`)
  );

  $$(".nav-link").forEach(b =>
    b.classList.toggle("active", b.dataset.page === name)
  );

  $("#sidebar")?.classList.remove("open");
  $("#overlay")?.classList.remove("show");
  $("#menuToggle")?.setAttribute("aria-expanded", "false");

  window.scrollTo({ top: 0, behavior: "smooth" });

  if (name === "fixtures") loadFixtures();
  if (name === "team-news") loadNews("team", "#teamNews");
  if (name === "transfers") loadNews("transfers", "#transferNews");
  if (name === "tracker") renderTracker();
}

// Hide the removed Match Analysis menu item.
$$('[data-page="analysis"]').forEach(el => el.remove());

// Navigation
$$("[data-page]").forEach(el =>
  el.addEventListener("click", e => {
    e.preventDefault();
    showPage(el.dataset.page);
  })
);

$$("[data-go]").forEach(el =>
  el.addEventListener("click", () => showPage(el.dataset.go))
);

$("#menuToggle")?.addEventListener("click", () => {
  const open = $("#sidebar").classList.toggle("open");
  $("#overlay")?.classList.toggle("show", open);
  $("#menuToggle").setAttribute("aria-expanded", String(open));
});

$("#overlay")?.addEventListener("click", () => showPage("home"));

// Dates
const dateOnly = d => d.toISOString().slice(0, 10);
const now = new Date();

if ($("#todayDate")) {
  $("#todayDate").textContent = now.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

if ($("#dateFrom")) $("#dateFrom").value = dateOnly(now);

if ($("#dateTo")) {
  $("#dateTo").value = dateOnly(new Date(now.getTime() + 7 * 86400000));
}

// API helper
async function api(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });

  const data = await response.json().catch(() => ({
    error: "Unexpected server response."
  }));

  if (!response.ok) {
    throw new Error(data.error || "Request failed.");
  }

  return data;
}

// Safe HTML helpers
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function escapeAttr(value) {
  return escapeHtml(value);
}

function safeImage(url, name) {
  if (!url) {
    return `<span class="badge-fallback">${escapeHtml((name || "?").slice(0, 1))}</span>`;
  }

  return `<img src="${escapeAttr(url)}"
    alt="${escapeAttr(name)} badge"
    loading="lazy"
    onerror="this.style.display='none'">`;
}

// Fixtures
function fixtureMarkup(m) {
  const date = new Date(m.utcDate);

  const when = date.toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });

  const score =
    m.homeScore !== null && m.awayScore !== null
      ? `${m.homeScore} - ${m.awayScore}`
      : (m.status === "IN_PLAY" ? "LIVE" : "VS");

  return `<article class="fixture-card">
    <div class="fixture-meta">
      <div class="fixture-comp">${escapeHtml(m.competition)}</div>
      ${escapeHtml(when)}<br>
      ${escapeHtml((m.status || "").replaceAll("_", " "))}
    </div>

    <div class="teams">
      <div class="team">
        ${safeImage(m.homeCrest, m.homeTeam)}
        <span>${escapeHtml(m.homeTeam)}</span>
      </div>

      <div class="team">
        ${safeImage(m.awayCrest, m.awayTeam)}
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
    const to = $("#dateTo")?.value ||
      dateOnly(new Date(Date.now() + 7 * 86400000));

    const data = await api(
      `/api/fixtures?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    );

    const matches = data.matches || [];

    const markup = matches.length
      ? matches.map(fixtureMarkup).join("")
      : `<div class="empty">No fixtures were returned for these dates. Try another date range.</div>`;

    if (target) target.innerHTML = markup;

    if ($("#homeFixtures")) {
      $("#homeFixtures").innerHTML =
        matches.length
          ? matches.slice(0, 12).map(fixtureMarkup).join("")
          : `<div class="empty">No fixtures available.</div>`;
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

$("#loadFixtures")?.addEventListener("click", loadFixtures);

// News
async function loadNews(type, selector) {
  const target = $(selector);

  if (!target) return;

  target.innerHTML = `<div class="loading">Loading news…</div>`;

  try {
    const data = await api(`/api/news?type=${encodeURIComponent(type)}`);
    const items = data.items || [];

    target.innerHTML = items.length
      ? items.map(item => `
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

// Server connection
async function checkHealth() {
  try {
    const data = await api("/api/health");

    if ($("#dataStatus")) {
      $("#dataStatus").textContent =
        data.footballDataConfigured ? "Football data configured" : "Setup required";
    }

    if ($("#dataStatusText")) {
      $("#dataStatusText").textContent =
        data.footballDataConfigured
          ? "Football data provider is configured."
          : "Add your football-data.org API token in the hosting environment.";
    }

  } catch {
    if ($("#dataStatus")) {
      $("#dataStatus").textContent = "Connection unavailable";
    }

    if ($("#dataStatusText")) {
      $("#dataStatusText").textContent = "The server could not be reached.";
    }
  }
}

// BetPawa booking code
function openBetpawa() {
  const code = $("#bookingCode")?.value.trim().toUpperCase();

  if (!code) {
    alert("Enter your BetPawa booking code first.");
    return;
  }

  const url = `${BETPAWA_URL}?bookingCode=${encodeURIComponent(code)}`;
  window.open(url, "_blank", "noopener,noreferrer");
}

$("#openBetpawa")?.addEventListener("click", openBetpawa);

// Bet Slip Analyzer
$("#analyzeSlip")?.addEventListener("click", async () => {
  const button = $("#analyzeSlip");
  const target = $("#slipResults");

  button.disabled = true;
  button.textContent = "Analyzing…";

  target.innerHTML = `<div class="loading">
    Checking the selection format and calculating odds…
  </div>`;

  try {
    const data = await api("/api/slip/analyze", {
      method: "POST",
      body: JSON.stringify({
        slipText: $("#slipText").value
      })
    });

    const selections = data.selections || [];
    const errors = data.errors || [];

    target.innerHTML = `
      <div class="result-summary">
        <div class="result-box">
          <small>SELECTIONS</small>
          <strong>${escapeHtml(data.selectionCount)}</strong>
        </div>

        <div class="result-box">
          <small>COMBINED ODDS</small>
          <strong>${escapeHtml(data.combinedOdds)}</strong>
        </div>

        <div class="result-box">
          <small>ODDS-IMPLIED COMBINED CHANCE</small>
          <strong>${escapeHtml(data.combinedImpliedProbability)}%</strong>
        </div>
      </div>

      ${selections.map((s, i) => `
        <article class="selection-result">
          <h4>${i + 1}. ${escapeHtml(s.fixture)}</h4>

          <p>${escapeHtml(s.market)} · <b>${escapeHtml(s.pick)}</b></p>

          <p>
            Odds: <b>${Number(s.odds).toFixed(2)}</b> ·
            Implied probability: ${escapeHtml(s.impliedProbability)}%
          </p>

          <span class="risk">${escapeHtml(s.risk)}</span>
          <p>${escapeHtml(s.note)}</p>
        </article>
      `).join("")}

      ${errors.length
        ? `<div class="notice">Some lines were skipped:<br>${errors.map(escapeHtml).join("<br>")}</div>`
        : ""}

      <p class="disclaimer">${escapeHtml(data.disclaimer || "Informational estimates only. No guaranteed wins.")}</p>
    `;

  } catch (err) {
    target.innerHTML = `<div class="notice">${escapeHtml(err.message)}</div>`;

  } finally {
    button.disabled = false;
    button.textContent = "Analyze my selections";
  }
});

// Bet Tracker
const STORAGE_KEY = "njk-pawa-tracker-v1";

function getBets() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveBets(bets) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(bets));
}

function fmtUGX(n) {
  return "UGX " + Number(n || 0).toLocaleString("en-UG");
}

function renderTracker() {
  const bets = getBets();

  const settled = bets.filter(b => b.status !== "pending");

  const net = settled.reduce(
    (sum, b) => sum + (
      b.status === "won"
        ? b.stake * (b.odds - 1)
        : -b.stake
    ),
    0
  );

  const wins = settled.filter(b => b.status === "won").length;

  if ($("#trackerNet")) $("#trackerNet").textContent = fmtUGX(net);

  if ($("#trackerWin")) {
    $("#trackerWin").textContent =
      (settled.length ? Math.round(wins / settled.length * 100) : 0) + "%";
  }

  if ($("#trackerCount")) {
    $("#trackerCount").textContent = String(bets.length);
  }

  if (!$("#trackerList")) return;

  $("#trackerList").innerHTML = bets.length
    ? bets.slice().reverse().map(b => `
      <article class="tracker-item">
        <div>
          <b>${escapeHtml(b.match)}</b>
          <p>
            ${escapeHtml(b.selection)} ·
            ${Number(b.odds).toFixed(2)} ·
            ${fmtUGX(b.stake)}
          </p>
          <span class="risk">${escapeHtml(b.status.toUpperCase())}</span>
        </div>

        <div class="tracker-actions">
          ${b.status === "pending"
            ? `<button class="small-btn win" data-settle="${escapeAttr(b.id)}" data-status="won">Won</button>
               <button class="small-btn loss" data-settle="${escapeAttr(b.id)}" data-status="lost">Lost</button>`
            : `<button class="small-btn" data-settle="${escapeAttr(b.id)}" data-status="pending">Reopen</button>`}

          <button class="small-btn" data-delete="${escapeAttr(b.id)}">Delete</button>
        </div>
      </article>
    `).join("")
    : `<div class="empty">No bets recorded yet.</div>`;
}

$("#betForm")?.addEventListener("submit", e => {
  e.preventDefault();

  const match = $("#betMatch").value.trim();
  const selection = $("#betSelection").value.trim();
  const odds = Number($("#betOdds").value);
  const stake = Number($("#betStake").value);

  if (!match || !selection || odds <= 1 || stake <= 0) return;

  const bets = getBets();

  bets.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    match,
    selection,
    odds,
    stake,
    status: "pending",
    createdAt: new Date().toISOString()
  });

  saveBets(bets);
  e.target.reset();
  renderTracker();
});

$("#trackerList")?.addEventListener("click", e => {
  const settle = e.target.closest("[data-settle]");
  const del = e.target.closest("[data-delete]");

  let bets = getBets();

  if (settle) {
    bets = bets.map(b =>
      b.id === settle.dataset.settle
        ? { ...b, status: settle.dataset.status }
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

// Initial website load
checkHealth();
loadFixtures();
loadNews("team", "#homeNews");
