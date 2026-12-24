# Territory Conquest

A complete browser-based, real-time multiplayer territory-conquest game for 2–6 players. The server owns the match state: clients can request orders, but cannot choose owners, army totals, dice, or turn order.

## Implemented features

- Private rooms with short five-character invite codes and a 2–6 player limit.
- Host controls, player readiness/connection indicators, host migration, leaving, and token-based reconnection.
- Original 42-territory SVG world across six regions, with interactive borders, owner colors, army counts, region bonuses, and responsive mobile layouts.
- Server-authoritative reinforcement, attack, and fortification phases.
- Territory-count reinforcements, full-region bonuses, adjacent dice battles, conquest, elimination, and last-player-standing victory.
- Live room lobby, turn/phase indicator, orders panel, selection details, battle log, notifications, victory screen, lobby return, and host restart.
- Optional generated Web Audio sound effects and a persisted sound setting.
- Static Node.js web server and persistent Socket.IO connections; no external asset or service dependency.

## Project structure

- `server.js` — HTTP static server, Socket.IO events, validation boundary, and state broadcasts.
- `game.js` — authoritative room and match engine.
- `public/map-data.js` — shared original map, regions, and adjacency data (UMD so browser and Node.js use the same source).
- `public/index.html`, `public/styles.css`, `public/app.js` — responsive game client.
- `tests/` — engine and real Socket.IO integration tests.

## Run locally

Requirements: Node.js 18 or newer and npm.

```bash
npm install
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The server deliberately binds to loopback by default for safe local development.

To play with two players, open two browser windows or browser profiles, create a room in one, and join with its code in the other. The host selects **Start conquest** once at least two players are connected.

Useful commands:

```bash
npm test       # engine + Socket.IO integration tests
npm run dev    # same server entry point for local development
```

Configuration is optional:

- `PORT` — HTTP port, default `3000`.
- `HOST` — bind address, default `127.0.0.1`.

## Deploy online

This repository does not deploy itself or publish a public URL. Deploy the same Node.js process to your own hosting provider with these requirements:

1. Use Node.js 18+ and run `npm install --omit=dev` followed by `npm start`.
2. Set `PORT` to the port assigned by the provider and set its bind address to `0.0.0.0` in the provider's deployment settings.
3. Use a single Node.js process for now. Rooms are held in server memory, so multiple replicas do not share matches.
4. Enable WebSocket support on any reverse proxy in front of the app. Socket.IO must be able to upgrade and maintain its persistent connection.
5. Put the deployed URL in front of players, then use **Create private room** and share the five-character code.
6. Keep the process running; restarting it clears active rooms. Use a process manager or hosting-provider health checks for recovery.

For a production internet deployment, add HTTPS at the provider or reverse proxy and restrict the deployment to your intended players until you add accounts or moderation.

## Rules implemented

- Each territory starts with 3 armies after the random round-robin deal.
- At the start of a turn, a player receives `max(3, floor(territories / 3))` armies plus bonuses for every region they completely control.
- Reinforcement armies can only be placed on territories owned by the current player.
- Attacks require an adjacent enemy territory and at least 2 armies in the source. The attacker rolls up to 3 dice and the defender up to 2; ties go to the defender.
- A conquest moves a legal occupying force and always leaves at least one army in the source.
- Fortification moves armies between adjacent territories owned by the current player and always leaves one behind.
- The End Turn button advances reinforcement → attack → fortification → the next active player.
- A player with no territories is eliminated. The last active player wins.
- Late joins are rejected after start. Reconnection is allowed with the original private token. Disconnected current players have their turns skipped safely.

## Tests performed

`npm test` runs 10 tests covering:

1. Two clients creating and joining a room over Socket.IO.
2. A six-player room, even territory deal, distinct colors, and overflow rejection.
3. Host-only start and rejection of late joins.
4. Initial armies, territory reinforcements, and full-region bonuses.
5. Valid deterministic dice combat and legal conquest movement.
6. Rejection of non-adjacent, own-territory, and army-less attacks.
7. Ownership/state synchronization and personalized player state.
8. Turn-phase ordering and rejection of actions during another player's turn.
9. Disconnect, turn skipping, token validation, and reconnection.
10. Elimination, victory, return to lobby, and a fresh match.
11. HTTP health checks, static client assets, Socket.IO client delivery, and private source-file rejection.

Also run syntax checks with:

```bash
node --check game.js
node --check server.js
node --check public/map-data.js
node --check public/app.js
```

## Remaining limitations

- Rooms and matches are in memory; a server restart ends the current matches.
- There are no user accounts, chat, spectator mode, saved replays, or cross-instance room sharing.
- Disconnected players keep their territories and are skipped on their turns; they are not automatically eliminated.
- The game is designed for one Node.js process unless external room storage and pub/sub are added.
- Browser audio depends on browser autoplay policy; the setting can be changed at any time.
