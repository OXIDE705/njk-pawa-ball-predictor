# NJK Pawa Ball Predictor

A public, mobile-first football information and bet-slip analysis website using Node.js, Express and vanilla HTML/CSS/JavaScript.

## What is included

- Responsive black, orange and white interface with collapsible mobile menu.
- Football fixtures from football-data.org, including club crests when the provider supplies them.
- Team-news and transfer-news feeds from BBC Sport and Sky Sports RSS feeds.
- BetPawa booking-code handoff to the official BetPawa Uganda website.
- Bet slip text analyzer for visitor-supplied selections.
- Basic odds-implied probability calculations and combined odds.
- Personal bet tracker stored locally in each visitor's browser.
- Server-side football API token, basic security headers, rate limiting and health endpoint.

## Important BetPawa limitation

The official BetPawa Uganda site has a booking-code field, but this project does **not** claim to have a direct BetPawa API. No public developer API has been verified for retrieving booking-code selections. The analyzer opens the official site with the supplied code; the visitor must confirm that BetPawa loads the slip and then paste the selections into NJK in this format:

`Home vs Away | Market | Selection | Decimal odds`

Example:

`Arsenal vs Chelsea | 1X2 | Arsenal win | 1.85`

The backend calculates the implied probability from the supplied odds. It does not independently verify the code, current odds, fixtures or selections. Do not describe this as automatic BetPawa retrieval.

Do not add unofficial scraping, bypass access controls, or store BetPawa passwords/session cookies. If BetPawa provides an authorised integration/API, implement it as a separate server-side adapter and test it with real codes before marking it live.

## Run locally

Requirements: Node.js 20 or later.

1. Extract the ZIP.
2. Open a terminal in the project folder.
3. Run `npm install`.
4. Copy `.env.example` to `.env`.
5. Add your football-data.org token to `FOOTBALL_DATA_TOKEN`.
6. Run `npm start`.
7. Open `http://localhost:3000`.

Without a football-data.org token, the site still opens, but live fixtures will show a configuration message.

## Deploy to Render

1. Create a new GitHub repository, for example `njk-pawa-ball-predictor`.
2. Upload the project files, keeping the `public` folder.
3. In Render, create a new **Web Service** and connect that repository.
4. Build command: `npm install`
5. Start command: `npm start`
6. Add environment variable `FOOTBALL_DATA_TOKEN` with your own token.
7. Deploy and test `/api/health`.

You can also use the included `render.yaml` as a starting point.

## Data provider notes

- football-data.org provides fixtures, competition and team information, and club crests subject to its plan and rate limits. Read its current documentation and terms before public launch.
- Team news and transfer news are filtered from public RSS feeds. Feed availability and categorisation can change. Headlines link to the original publisher.
- The tracker uses browser localStorage. It is private to that browser/device and is not synced across devices or backed up to a server.

## Before a wider public launch

- Confirm the football-data.org plan permits the intended public display and attribution.
- Review publisher RSS terms and linking requirements.
- Add privacy policy, terms of use, responsible-gambling information and contact details.
- Consider persistent, user-authenticated storage only if you later want cross-device bet tracking.
- Test booking-code handoff with real BetPawa codes. A URL handoff is not proof of successful retrieval.
- Do not present odds-implied probabilities as independent model predictions.
- Bet responsibly. No prediction is guaranteed.
