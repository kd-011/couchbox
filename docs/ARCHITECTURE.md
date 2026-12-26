---
slug: games-architecture
name: Games architecture
repo: .
status: active
last_verified: 2026-12-07
---

# Games: how it is built

One Node process: a plain `node:http` server plus a `ws` WebSocket endpoint at `/ws`, serving vanilla ES module JavaScript with no build step and no database. Each game is a pure, isomorphic engine that runs on the server for rooms and in the browser for pass and play, so the two modes cannot drift. Runtime dependencies are `ws` and `qrcode-generator` only. <!-- src: server.mjs:1-14, package.json#dependencies, games/_kit/runtime.js:1-4 -->

```mermaid
flowchart LR
  P[Phones] -->|wss /ws| S[server.mjs]
  TV[TV /tv/CODE] -->|wss /ws| S
  S --> R[lib/rooms.mjs rooms]
  R --> D[(data/ room snapshots)]
  R --> C[lib/crew.mjs] --> D2[(data/crew/ profiles)]
  R --> RT[games/_kit/runtime.js]
  RT --> E[games/id/engine.js]
  One[One phone, offline] -.->|public/js/pass.js| RT
  S --> PK[lib/packs.mjs JSON files]
  S --> AI[lib/ai-packs.mjs] --> OR[OpenRouter]
```

## Components

- `server.mjs`: HTTP routes, static files, the per-game rules pages, sitemap, QR SVGs, `/healthz`, the packs API and the WebSocket upgrade. <!-- src: server.mjs:349-442, server.mjs:444-504 -->
- `lib/rooms.mjs`: the RoomManager. Transport-agnostic (a connection is any object with `send` and `close`), server-authoritative, held in memory and snapshotted to `data/`; its header documents the whole wire protocol. <!-- src: lib/rooms.mjs:1-52 -->
- `lib/crew.mjs`: the crew store. One plain file per remembered player under `data/crew/`, holding the record and a hash of each device key; the RoomManager folds a finished night into it and answers the `crew` socket message. <!-- src: lib/crew.mjs:1-10, lib/rooms.mjs:34-36 -->
- `lib/registry.mjs`: discovers every `games/<id>/` folder at start-up and validates its engine, client, rules and packs. <!-- src: lib/registry.mjs:1-13, lib/registry.mjs:61-63 -->
- `games/_kit/`: shared isomorphic code. `runtime.js` is the one place that drives an engine; `drinks.js` is the drink engine; `night.js` keeps Party Night; `kit.js` and `palette.js` are helpers for engines. The 30 games live beside it as one folder each. <!-- src: games/_kit/runtime.js:1-4, games/_kit/drinks.js:1-3, games/_kit/night.js:1-5, games/_kit/kit.js:1-4 -->
- `games/<id>/`: one folder per game, `engine.js` (state machine), `client.js` (renders views to HTML strings), `rules.md`, optional `content.json`, `packs/`, `icon.svg`, `style.css`. Contract: docs/GAME-MODULES.md. <!-- src: docs/GAME-MODULES.md:20-31 -->
- `public/`: the app shell (`index.html`), `js/` modules (router in `app.js`, rooms in `room.js`, the TV in `tv.js`, the socket client in `net.js`, pass and play in `pass.js`, rendering in `surface.js`, the crew screen in `crew.js`, shared moments and effects in `fx.js` and `sfx.js`), `style.css`, the vendored ui-kit in `kit/`, the service worker and the static pages. <!-- src: public/js/app.js:1-2, public/js/room.js:1-2, public/js/tv.js:1-2, public/js/net.js:1-3, public/js/pass.js:1-2, public/js/surface.js:1-3, public/js/crew.js:1-3, public/js/fx.js:1-4, public/kit/kit.css:1-3 -->
- `lib/packs.mjs`, `lib/curated.mjs`, `lib/ai-packs.mjs`, `lib/profanity.mjs`, `lib/ratelimit.mjs`: custom, curated and AI packs, the profanity gate and an in-memory sliding-window limiter. <!-- src: lib/packs.mjs:1-6, lib/curated.mjs:1-11, lib/ai-packs.mjs:1-5, lib/profanity.mjs:1-5, lib/ratelimit.mjs:1-4 -->
- `lib/lan.mjs` and `bin/couchbox.mjs`: the one-command local-network start. <!-- src: lib/lan.mjs:1-2, bin/couchbox.mjs:1-10 -->
- `lib/plays.mjs`: parses the `[rooms]` journal lines into a per-game summary. `lib/testhooks.mjs`: QA-only state hooks. <!-- src: lib/plays.mjs:1-12, lib/testhooks.mjs:1-6 -->
- `scripts/export-public.mjs` and `scripts/secret-scan.mjs`: publish a scrubbed copy of the repo to the public GitHub repository. <!-- src: scripts/export-public.mjs:1-23 -->

## Data flow

- Room: a phone opens `/ws` (same-origin check, 32 KB message cap, 30 sockets per client IP, 4000 in total), sends `create` or `join`, and `lib/rooms.mjs` runs each `act` through `runtime.js`. Every player then gets `{ t:'state' }` with only their own view, and each TV gets `{ t:'tv' }` with the public view. <!-- src: server.mjs:446-472, lib/rooms.mjs:9-52 -->
- Remote players: a player marked remote (`{ t:'remote' }`, or `remote: true` on join) is also sent `tv`, the TV's public view, in every state message, and `public/js/room.js` draws it beside their own view. While one is connected, `lagAllowance` makes the room's deadline timer wait a quarter second plus the round trip the phone last reported (at most three seconds), and `public/js/clock.js` turns stamped ping/pong round trips into each phone's clock offset. <!-- src: lib/rooms.mjs:1116-1124, lib/rooms.mjs:1160-1165, public/js/clock.js:7-9 -->
- The runtime clones state per action and rolls back a rejected one, so a bad action leaves the game untouched. <!-- src: games/_kit/runtime.js:76-84 -->
- Each socket is rate limited by a token bucket (20 messages a second, bursts of 40), and pings every 20 seconds drop dead connections, which starts host failover after a 30 second grace. <!-- src: lib/rooms.mjs:232-240, server.mjs:496-504, lib/rooms.mjs:127 -->
- Pass and play: `public/js/pass.js` drives the same engine locally and shows a hide-and-pass screen whenever the engine's `passTurn` says someone needs a private look. <!-- src: public/js/pass.js:1-4 -->
- Packs: `POST /api/packs` and `POST /api/packs/ai` take size-capped JSON bodies (80 KB and 4 KB); `GET /api/packs/<code>` returns one pack. It is the only JSON API; every other route is GET or HEAD. <!-- src: server.mjs:133-162, server.mjs:356-362 -->
- Static: HTML and text pages get `{{origin}}`, `{{host}}` and `{{contact}}` filled per request, so no domain is hard-coded. The origin is `GAMES_SITE_URL`, else the request's `Host` header. <!-- src: server.mjs:188-192, server.mjs:213-219 -->
- The service worker precaches the shell and every game's files and serves network-first, so a deploy is picked up on the next load and one-phone play works offline. <!-- src: public/sw.js:1-4 -->

## Storage

- Rooms: held in process memory and snapshotted to plain files under `data/` (override with `GAMES_DATA_DIR`), one `rooms/CODE.json` per room plus `clock.json`. A room closes 15 minutes after the last socket leaves or after 3 hours idle, and at most 2000 exist at once; a restart does not close them. <!-- src: lib/rooms.mjs:128-129, server.mjs:92, lib/snapshots.mjs:1-6 -->
- A snapshot holds players and their rejoin tokens, stage, game state, the night and its queue, settings and the idempotency ids of recent taps; sockets, TVs and timers are not saved. Writes are atomic (temp file, then rename), debounced one second after a change, and made for every room on SIGTERM and SIGINT. <!-- src: lib/rooms.mjs:1303-1308, lib/rooms.mjs:1340-1345, server.mjs:516-526, lib/snapshots.mjs:31-35 -->
- At start-up `restore()` reads them back before the server listens. Rooms run on a room clock, wall time minus the time the server spent down, so a running timer has the same time left after a restart; a server down for longer than a room lives (15 minutes) restores nothing. A corrupt or version-mismatched file, or a game whose engine cannot read its saved state, is skipped with a log line. <!-- src: lib/rooms.mjs:1382-1389, lib/rooms.mjs:1303-1308, lib/snapshots.mjs:14-15 -->
- Snapshots hold tokens and every player's secrets, so `data/` and its files are owner-only (0700, 0600), `data/` sits outside the folders the server serves, and the server refuses a `GAMES_DATA_DIR` inside `public/` or `games/`. <!-- src: lib/snapshots.mjs:24-27, lib/snapshots.mjs:34, server.mjs:92-98 -->
- A stopping server closes every socket with code 1012; the client then retries about every second for a minute instead of backing off, rejoins by token and carries on. <!-- src: server.mjs:516-527, public/js/net.js:17-22, public/js/net.js:103-104 -->
- Crew: one `crew/c<hex>.json` per profile under `data/`, owner-only like the room snapshots, written atomically. It holds the name, face, colour, counters and best per game, plus the SHA-256 of each device key (at most six); the keys themselves live only in each phone's localStorage. A file that cannot be read is set aside as `.corrupt` and costs only that profile. <!-- src: lib/crew.mjs:6-11, lib/crew.mjs:17-19, lib/crew.mjs:23 -->
- Browser localStorage: the pass-and-play game, player name, rejoin token, last game, tier and the 18+ flags. <!-- src: public/js/pass.js:24-34, public/js/app.js:439-443, public/js/room.js:24-36, public/js/ui.js:383-386 -->
- Custom and AI packs: one JSON file per pack under `GAMES_PACKS_DIR` (default `~/.local/share/games-packs`), outside the repo, plus `ai-pack-spend.json` for the daily cap. <!-- src: server.mjs:76-84, lib/packs.mjs:1-6 -->
- Logs: `[rooms]`, `[packs]` and `[ai-packs]` lines on stdout, with no names or IP addresses. <!-- src: docs/TELEMETRY.md:1-5, public/privacy.html:20-25 -->

## Auth

No login and no accounts: every route is public. A room code is low-trust by design; a rejoin token held in the browser lets a player reclaim their seat, also after a server restart. The crew is the one place that remembers a person: a random device key held by the phone proves membership, and only a phone already in the crew can read the crew. <!-- src: server.mjs:67-69, lib/rooms.mjs:448-449, lib/rooms.mjs:1307-1308 -->

## External services

- OpenRouter chat completions for the AI pack maker: `OPENROUTER_API_KEY`, `GAMES_AI_PACK_MODEL`, `GAMES_AI_PACK_DAILY_CAP_USD`, `GAMES_AI_REFERER`. <!-- src: lib/ai-packs.mjs:11, .env.example:23-28 -->

## Unverified

- The production host and its TLS proxy are configured outside this repo.

## Generated facts

<!-- auto:start -->
- package: games
- npm scripts (9): start, lan, test, e2e, canary, plays, deps, scan, export
- dependencies (2): qrcode-generator, ws
- devDependencies (1): playwright-core
<!-- auto:end -->
