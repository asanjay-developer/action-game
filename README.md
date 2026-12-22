# Auction '25

A browser-only, real-time multiplayer cricket player auction built around **IPL 2025 squads**.
Two to ten friends share a room, take charge of the ten IPL 2025 franchises and bid against
each other (and optional CPU rivals) for a 225-player pool drawn from the 2025 squads.

Built with **TypeScript**, **React + Vite** on the front end and **Node.js + Socket.IO** on the
back end. No database, no accounts, no paid APIs and no Docker required.

> Fan-made, unofficial project. Not affiliated with the IPL, BCCI or any franchise. Team names
> and colours are used for identification only; all crests are original monograms. Player data
> comes from the publicly listed IPL 2025 squads.

## Features

- **Rooms for 2–10 managers** — the host opens a room, friends join with a 5-character code or an
  invite link (`/?room=CODE`).
- **Ten IPL 2025 franchises** — CSK, DC, GT, KKR, LSG, MI, PBKS, RR, RCB and SRH. Managers can
  claim an open team or switch teams in the lobby before the auction starts.
- **225 players from IPL 2025 squads only** — every player who was part of a 2025 squad
  (including mid-season replacements, excluding pre-season withdrawals), with no 2016-era pool.
- **Real-time bidding** — server-authoritative prices in whole lakhs. The first bid is the base
  price; every following bid raises by the configured minimum increment.
- **1, 3 or 5 minute bid clock** — every accepted bid resets the clock to full. The last 10
  seconds are highlighted as the hammer approaches.
- **Sold or unsold only** — the top bid when the clock hits zero wins the player; no bids means
  unsold. There are no ties or re-auctions.
- **Squads of 18–25 players** — each franchise starts with **₹120 Cr (12,000 lakh)**. Squads
  stop filling at 25 players, and managers cannot bid away the purse or the player supply needed
  to reach the 18-player minimum.
- **Optional 8-overseas cap (on by default)** — a squad can hold at most 8 overseas players when
  enabled. The host can switch the cap off in the lobby for an uncapped game.
- **Auto-filled minimum squads** — if bidding ends with a squad below 18 players, unsold lots
  are assigned at base price to bring it up to the minimum (and at least 10 domestic players
  when the overseas cap is on).
- **CPU rivals (optional, on by default)** — any team left open when the host starts is run by a
  CPU manager that values players from their rating and base price, keeps a reserve for
  remaining squad slots, respects the overseas cap and bids with natural delays. Turn CPU rivals
  off to require all ten teams to be human-managed before starting.
- **Reconnect-friendly** — sessions are stored in `localStorage`. Reloading or losing the
  connection rejoins your seat; the host role passes to another connected manager if the host
  leaves (immediately on Leave, after about 6 seconds on a dropped connection).
- **Leaving mid-auction** — a departing manager's team stays in the auction under CPU control.
  Leaving the lobby simply frees the team.
- **Mobile-first interface** — three-column broadcast board on desktop, sticky bid bar on mobile,
  light and dark themes, and keyboard bidding with `Space` or `B`.

## Quick start

Requires **Node.js 20.19+ or 22** (developed on Node 22).

```bash
npm install
npm run dev
```

Open <http://localhost:5173>. Vite serves the client and proxies `/socket.io` and `/api` to the
game server on port `3001`.

### Production build

```bash
npm run build
npm start
```

The Express server serves the built client from `dist/client` and hosts Socket.IO on the same
port, so open <http://localhost:3001>.

### Docker (optional)

```bash
docker build -t auction-2025 .
docker run --rm -p 3001:3001 auction-2025
```

## How to play

1. **Create a room** — enter your name, pick a franchise and optionally adjust the bid timer,
   minimum increment, overseas cap or CPU rivals, then share the code or invite link.
2. **Claim teams** — friends open the link, enter a name and pick an open franchise. In the
   lobby anyone can tap an open team to switch to it; the host can change settings until the
   auction starts.
3. **Start** — the host starts once at least **2 connected managers** are in the room (and either
   CPU rivals are on or all 10 teams are claimed). Open teams become CPU teams when CPU rivals
   are on.
4. **Bid** — 225 players go under the hammer in order (marquee players first, then by role,
   shuffled within each group). Press the bid button, the mobile bid bar or `Space` / `B`.
5. **Hammer falls** — when the timer expires the lot is marked **SOLD** or **UNSOLD**, the result
   stays on screen for a few seconds, then the next lot opens automatically.
6. **Recap** — after all lots (or when every squad is full at 25) the recap lists every squad,
   overseas count and spend. Short squads are topped up to 18 from unsold lots at base price.
   The host can press **Run it back** to reset the room to the lobby for another auction.

### Rules in short

| Rule | Value |
| --- | --- |
| Franchises | 10 (IPL 2025: CSK, DC, GT, KKR, LSG, MI, PBKS, RR, RCB, SRH) |
| Managers per room | 2–10 humans, plus CPU-controlled open teams |
| Player pool | 225 players from IPL 2025 squads, base prices ₹30 L / ₹50 L / ₹1 Cr / ₹1.5 Cr / ₹2 Cr |
| Starting purse | ₹120 Cr (12,000 lakh) per franchise |
| Squad size | 18–25 players |
| Overseas limit | 8 per squad (optional, on by default) |
| Bid timer | 1, 3 or 5 minutes, reset on every bid (1 minute default) |
| Minimum increment | ₹25 L, ₹50 L or ₹1 Cr (default ₹25 L) |
| Bid steps | First bid at base price, then exactly one increment per bid |
| Outcomes | Sold to the top bidder, or unsold if nobody bids |
| Short squads | Auto-filled to 18 at base price from unsold lots after the hammer |

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | Port for the production Express + Socket.IO server (also read by the Vite proxy). |
| `HOST` | `0.0.0.0` | Bind address for the production server. |
| `CLIENT_ORIGIN` | _(same origin)_ | Comma-separated allowed origins when the client is hosted separately from the server. |

Rooms are kept in memory. Idle lobby rooms expire after 30 minutes without connected managers,
active rooms 20 minutes after everyone disconnects, and any room after 8 hours of inactivity.

## Project layout

```
shared/            Domain types, constants, IPL 2025 teams, 225-player pool, squad rules and formatting helpers
server/
  engine.ts        Authoritative auction engine: lobby, teams, CPU bidders, timers, results, minimum-squad enforcement
  app.ts           Express + Socket.IO wiring, validation, static client serving
  index.ts         Production entry point
src/
  App.tsx          Socket lifecycle, session resume, routing, toasts
  screens/         Home, Lobby, Auction, Recap, ResumeGate
  components/      Reusable UI primitives (team badges, settings, toasts, top bar…)
  lib/             Typed socket API, session storage, formatting/clipboard helpers
  styles/          Design tokens and mobile-first stylesheets (light + dark)
tests/             Engine unit tests and Socket.IO integration tests
```

All money is stored and calculated on the server as integer lakhs (₹1 Cr = 100 lakh) to avoid
floating point rounding.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the game server (`tsx watch`) and Vite dev server together. |
| `npm run dev:server` / `npm run dev:client` | Run either half separately. |
| `npm run build` | Builds the client (`dist/client`) and bundles the server (`dist/server`). |
| `npm start` | Runs the production server. |
| `npm run typecheck` | Type-checks both client and server. |
| `npm test` | Runs engine and Socket.IO integration tests with `node:test`. |
| `npm run preview` | Builds, then runs the production server. |

## Testing notes

The server accepts injectable engine options (`allowedBidSeconds`, `resultDelayMs`,
`cpuOpenDelayMs`, `cpuRespondDelayMs`, `cpuSafetyMs`, `rng`, TTLs) through `createAppServer`, which
the test suite uses to keep timers short and deterministic. Production rooms always use the
standard 1/3/5-minute timer and increment choices from `shared/constants.ts`.
# action-game
# action-game
# action-game
