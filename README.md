# Krikbuzz Live

A real-time cricket match centre with AI. India AI Open 2026, Round 2 (Full Stack Developer, Build).

## Run it

Needs Node 20.12 or newer.

    npm install
    cp .env.example .env    # then set JWT_SECRET, ADMIN_EMAIL and ADMIN_PASSWORD
    npm run dev
    npm test

For the screens, run `npm run dev:web` in a second terminal and open http://localhost:5173.

With no `DATABASE_URL`, an embedded Postgres is used and saved in `.data/`.

## Feature status

| Feature | Status |
|---|---|
| M1 Auth and roles | Done |
| M2 Live feed | Done |
| M3 Realtime | Done |
| M4 Predictions | Done |
| M5 Fan chat | Done |
| M6 AI | Done |
| M7 Product quality | Done |
| G1 Two instances with Redis | Not done |
| G2 AI innings summary | Not done |
| Bonus: voice "Ask the match" | Done (Chrome and Edge) |
| Bonus: offline scorecard | Done |

## Load test

    npm run loadtest -- https://krikbuzz-live-nwus.onrender.com

Connects 50 fans, checks that each gets every ball within 1 second, then checks reconnect replay.

## Check the AI

    npm run check:ai

Uses your real key to write commentary for one match, sort some questions and moderate some messages.

## Test logins

To add once deployed.

## AI usage log

| Date | Tool | Used for | How I checked it |
|---|---|---|---|
| 22 Dec | Claude | Day 1 starter: auth, roles, tables, tests | |
| 22 Dec | Claude | Day 2: match engine, scorecard, WebSocket hub, tests | |
| 22 Dec | Claude | Predictions, leaderboard, chat, tests | |
| 23 Dec | Claude | AI commentary, Ask the match, chat moderation, tests | |
| 23 Dec | Claude | Web screens, voice questions, offline scorecard | |
