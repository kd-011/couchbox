# Design

Device: phone-first. Tier: personal-pwa (the maintainer's own parties: one phone in each hand, a TV on the wall; the public site is not the audience).

## Direction

Product: Games, party games for one lounge room, played on phones with a TV as the stage.
Character: a game-show warm-up. Loud, warm, confident, a little cheeky. Chunky and tactile, never moody.
World: a dark studio floor with one lit set. Ink and amber carry the platform; each game owns one colour (`meta.accent`) that floods the screen it is played on: the stage glow, the primary button, timers, picks and the TV backdrop.
Moments: the room code dealt as four physical tiles, a player's seat popping in, the lobby Start whoosh, the full-screen flood of a game's colour, the Deadly strobe.
Signature: the colour-flood game card and the four code tiles, identical on the phone and the TV.

The redesign keeps the flood-card identity because it already works at arm's length and across a room. What changed is the system under it: plates instead of outlines, one type scale for phone and TV, tiers as a word with a pip instead of an alert badge, and a shell built around a tap budget (below). Portrait phone first (390x844 is the journey viewport), the TV (`/tv/CODE`, 1440x900 and up) second. Dark only.

## Identity

The stage light: every screen glows in its game's accent colour, so a glance at the room tells you which game is on.

## Type

One display face, Bricolage Grotesque, squeezed narrow and heavy (`font-stretch` 76 to 90) for anything read from a distance. System sans for body. One scale, named once and used on the phone and the TV; the TV block swaps the values, never the names, so a screen built from the tokens is right on both.

| Token | Phone | TV (`body.tv-mode`) | Use |
| --- | --- | --- | --- |
| `--fs-hero` | `clamp(52px, 14.5vw, 88px)` | 7vw | wordmark, the game's name on its start card, the TV code |
| `--fs-title` | 32px | 4.2vw | a screen's question or heading (`.q`) |
| `--fs-head` | 24px | 2vw | sheet titles, row titles, the "now" line |
| `--fs-body` | 16px | 1.4vw | reading text, buttons |
| `--fs-meta` | 13px | 1vw | facts, tags, small print; never below 13px |

TV floor: nothing on the TV is under 22px at 1920x1080 (`--fs-meta` is 1.2vw there), so a tag, a name in the footer or the join line is readable from the sofa. `e2e/frame.spec.mjs` measures it.

Display weight 800 for titles and the wordmark, 700 for buttons and row names. Numbers use tabular figures. No second display face and no all-caps body text; small uppercase is for a seat's state tag and a section label only.

## Colour

- Ground `--bg` #0b0812, then plates `--surface` (#1a1427), `--surface-2`, `--surface-3`. A plate inside a sheet steps up one level.
- Amber `--amber` is the platform's own accent: Surprise me, Join, the TV code, counts. A game never uses amber for itself.
- The game accent `--accent` with its readable `--accent-ink` floods the game's card, its Start button and the glow behind its screens. Platform screens with no game use violet.
- Meaning colours: `--good` ready and correct, `--bad` errors, `--deadly` the Deadly tier only.
- A tier is a word with a pip, in the tier's colour (`.pill-amber`, `.pill-deadly`, `ui.tierPill`). Never a skull badge, never a filled alert pill.

## Surfaces

- A plate is a solid fill with a lit top edge (`--plate`). No 1px outlines on surfaces; an outline is for a focused input and a chosen option only.
- Raised things (buttons, chips) carry the chunky bottom edge (`--press`); pressing sinks them 2px.
- Radii: 14 (chips, small controls), 20 to 22 (plates, rows), 26 to 30 (hero cards, sheets).
- Colour-flood cards: the accent fill, a soft white wash from the top right, halftone dots in the card's ink fading up from the bottom, a darker disc carrying the game's icon.
- The stage light (a fixed glow in the accent) and film grain sit behind every screen. Nothing else is decorative.

## Motion

- Springy and short: 150 to 300ms for a response, up to 600ms for an entrance. `--ease` for fades and slides, `--spring` for anything that lands.
- Press: translateY(2px) and a tiny scale. Lists stagger in at 25 to 40ms a row, capped at ten.
- Arrivals pop (seats, counts, ready ticks); the code tiles deal in once and a join never re-deals them.
- Screens fade in; they never slide the stage light (opacity only on `.screen`).
- `prefers-reduced-motion` keeps fades and drops movement (the global rule in `style.css`).

## Moments

Four shared moments, markup any game calls from `player()` and `tv()` (`ui.reveal`, `ui.countIn`, `ui.scoreDelta`, `ui.winner`; documented in `docs/GAME-MODULES.md`), plus the platform's own game-over takeover. They share one look so every game's big beat feels like the same show:

- Reveal: the answer sits under a cover in the game's colour, a drumroll holds it, a thump lifts it and the answer springs up.
- Count-in: 3, 2, 1, Go in hero type, one a second, a beat each.
- Score change: a green `+n` chip that pops beside the number, and the number counts up to its new total.
- Winner: a spotlight of rays behind the winner's face and name in hero type, confetti and the fanfare, once.
- Game-over takeover (platform, TV and the shared one-phone screen only): the game's colour floods the screen over the result for about three and a half seconds, naming the winner when the view carries `scores`, else "That's the game". A tap dismisses it. Phones get confetti and a buzz; they keep their own result screen.

A moment's sound is stage-only (TV and the shared phone), so five phones never drumroll at once; a phone gets a haptic instead. Each fires once per key and never on a fresh page load. Under reduced motion the cover is gone and the answer shows at once, count-in shows "Go", chips and counters sit still.

## Sound and touch

Sound is one switch (`ui.soundButton`, on unless the player turned it off, kept in `localStorage` as `games.sound`; the browser holds audio until the first tap). It sits in every frame: the phone's play bar in a room and in pass and play, and the TV's corner. A sound that marks a player's own action has a haptic twin of the same weight. One vocabulary: `blip` a selection, `pop` someone arriving, `good` a ready tick, `whoosh` Start and phase changes, `chime` and `fanfare` a result, `drumroll` then `hit` a reveal, `count` a count-in beat, `up` a score going up. No sound on typing and none on a screen that only loads.

## The tap budget

The shell is built to a budget measured on the host's phone, from the open site to a game running on the TV:

- First time hosting: 3 taps (the game, Play on everyone's phones, Start). The name field is already focused and typing is free.
- Hosting again: 2 taps (Host it again on the home page, Start).
- The TV is a remote and a four-letter code at `/tv`; the lobby prints the address and code so nobody opens a sheet to learn them.
- Lining up a Party Night: one picker, many games; every extra game is one tap.

A new shell screen that adds a tap to these paths needs a reason in its PR.

## System

Tokens: `public/style.css` (`:root`). Kit: `public/kit/` (vendored ui-kit, changes go upstream); its class names stay as they are. Game styles: `games/<id>/style.css`. Icons: original SVGs from `public/js/ui.js` `icon()` and `public/kit/icons.svg`; game art is each game's `icon.svg`. Font: `public/fonts/bricolage.woff2`.

## Refuses

- Stock art, stock photography or third-party illustration: every icon is drawn for the site (stated on `/credits`).
- A second display face or a light theme.
- Motion that ignores `prefers-reduced-motion`.
- Ads, sign-up walls or anything between a player and the game.
- Hint text that restates a screen, duplicate totals (one readiness message, not two), an outlined card, a skull badge.

## Surfaces

- Home: operating. Jump back in first (a returning host's one tap: "Host <game> again"), then Surprise me and Party Night, then join by code, then search with one chip rail, then the games.
- Game start: operating. Pick the tier, name if it is the first time, one tap to host or pass.
- Join (`/join`, `/r/CODE` before seating): operating. Four slots or the name, one tap.
- Room lobby (host and players): operating. Code tiles, Invite, the TV line, seats, the game and tier, Start. One readiness message (the "now" strip), never a count beside it. Desktop: the room on the left, the settings on the right.
- Crew (`#/crew`, the people icon on the home page): operating. The leaderboard first, then a card per remembered player with their record; rename, add another phone, claim and delete sit on the player's own card. A phone outside the crew sees no crew.
- Remote player in a room: operating. The page carries two panes, the player's own controls and the "Shared screen" (the TV's public view). On a phone they are two tabs, "Your screen" (the default) and "Shared screen"; on a laptop they sit side by side. A game that needs the room says so in the lobby instead.
- Settings and the Party Night picker: sheets. Plates step up to `--surface-2`; the picker stays open while a host lines up games.
- In game, phone: operating. The frame is a play bar (menu, the game's disc and name over its tier or drink chip, the sound switch, the room code), the one-line "now" strip, the player's private view and the host bar.
- TV `/tv/CODE`: operating at distance. Code and QR huge in the lobby; in play a slim bar (the game, the way in), the game's public view, the players along the foot. An empty side column never pushes the stage off centre.
- Pass and play: operating. The hand-over floods the screen in the next player's colour: their face large, their name in hero type, and the one button wearing their colour.
- Rules page `/games/<id>`: persuading. How to play, tiers, one Play button.
- Privacy, credits, 404: plain prose pages in the same shell.

## Interview (assumed, from the plan brief)

- Audience is the maintainer's own parties, not strangers; fewer taps to start beats onboarding.
- Operating surfaces: the task is host or join fast; the states that matter are offline, not enough players, a room that has ended, and a slow connection.
