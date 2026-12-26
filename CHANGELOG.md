# Changelog

## Unreleased

The project is now called couchbox (renamed from party-games). The old GitHub URL redirects.

- The command is `npx github:kd-011/couchbox`, the `bin` entry is `couchbox`, and the compose service is `couchbox`.

If you host a copy, set `GAMES_CONTACT_EMAIL`: it now defaults to a placeholder. `GAMES_AI_REFERER` now defaults to nothing.

### The December upgrade: thirty games, remote play, rooms that survive

- Thirty games, double the old lineup. New: Kings Cup, High Low, Punchline, Dealer, Mashup, Who Said It, One Night, Forbidden, Pecking Order, Hum It, Hot Potato, Categories, Charades, Missions and Reflex. Each plays one phone round or in a room with a TV, in all three tiers, and ships 10 or more packs where it has a deck.
- The original games were played through and improved: Sketchy phrases instead of single nouns, Salad Bowl starts from a stocked bowl, Paranoia's prompts vary their shape, Werewolf's rules fit one screen with a default role set, Tune In has three room-splitting packs, Never Have I Ever's Deadly tier has a dare round, Imposter and Spyfall say who goes first or may guess.
- Rooms survive a restart or deploy: they are saved as plain files under `data/` and restored at start-up, and a running timer keeps its time.
- Remote play: a player who cannot see the TV gets the shared screen inside their own page, beside their controls. Five games need everyone in the room and the lobby says so.
- Crew: people at your table are remembered across nights with a record of games, wins, titles and drinks, kept as plain files tied to a phone, with no accounts.
- A redesigned shell, in-game frame, TV and results, one type scale on phone and TV, and shared reveal, count-in, score and winner moments with sound and haptics.
- The lobby says readiness once, and hosting takes three taps the first time and two after.
- Removed: the Host Box hardware and its pages.
- Upgrading: nothing to configure. The first start after this creates `data/` next to `server.mjs`; it is gitignored and owner-only. Old links to the retired Kings and Higher or Lower go to the home page.

## 0.2.0

Self-hosting no longer needs a reverse proxy for a night in, and a first-time group gets in faster.

- `npx github:kd-011/party-games` starts it on your network and prints the address and a QR code. `npm run lan` does the same from a clone.
- Docker: a `Dockerfile` and `compose.yaml`, running as a non-root user with custom packs in a volume.
- QR codes on a home network now say `http`. They used to say `https` for anything but localhost, which would have failed on every phone.
- The room lobby shows the join QR on screen while the room is short of players, with no tap needed.
- Typing the fourth letter of a room code moves on by itself.
- Copy link works on plain `http`, where browsers have no clipboard API.
- A join no longer re-deals the code tiles and every seat on the phones already in the lobby.
- The lobby warns when it is open on `localhost`, where its QR code could not work on a phone.
- A port already in use now says so and names the setting to change.

## 0.1.0

First public release: fifteen games, three tiers, Party Night, pass and play, rooms with a TV view.
