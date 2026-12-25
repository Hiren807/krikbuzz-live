# Krikbuzz Live

A real-time cricket match centre with AI: live scoreboard, ball-by-ball commentary, over predictions, fan chat and "Ask the match". India AI Open 2026, Round 2 (Full Stack Developer, Build).

**Live:** https://krikbuzz-live-nwus.onrender.com

How it works and why: [ARCHITECTURE.md](ARCHITECTURE.md)

## Test logins

| Role | Email | Password |
|---|---|---|
| Fan | fan@example.com | krikbuzz-demo-2026 |
| Admin | admin@example.com | krikbuzz-demo-2026 |

These are shared demo accounts with no private data. The admin gets a "Bowl 6 balls" button, limited to 5 uses a minute.

## Run it

Needs Node 20.12 or newer. No database to install: with no `DATABASE_URL`, an embedded Postgres is used and saved in `.data/`.

    npm install
    cp .env.example .env    # then set JWT_SECRET, ADMIN_EMAIL and ADMIN_PASSWORD
    npm run build
    npm run dev

Open http://localhost:3000. While editing the screens, also run `npm run dev:web` and use http://localhost:5173, which reloads on save.

| Setting | Needed? | What it is for |
|---|---|---|
| `JWT_SECRET` | Yes | Signs login tokens. At least 32 characters |
| `DATABASE_URL` | In production | Postgres connection string |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | No | Creates the private admin account |
| `DEMO_PASSWORD` | No | Creates the two test logins above |
| `GEMINI_API_KEY` | No | Without it: plain commentary, keyword answers and a word filter |
| `GEMINI_MODEL` | No | Default `gemini-3.5-flash-lite` |

## Feature status

| Feature | Status |
|---|---|
| M1 Auth and roles | Done |
| M2 Live feed and scorecard | Done |
| M3 Realtime with replay | Done |
| M4 Predictions and leaderboard | Done |
| M5 Fan chat with moderation | Done. Match Bot also replies to every message, using only the scorecard |
| M6 AI commentary and "Ask the match" | Done |
| M7 Product quality | Done |
| G1 Two instances with Redis | Not done. The plan is in ARCHITECTURE.md |
| G2 AI innings summary | Not done |
| Bonus: offline scorecard (PWA) | Done |
| Bonus: voice "Ask the match" | Done. Needs a browser with speech recognition, such as Chrome. Spoken questions are answered aloud, and "Hear again" repeats the answer |

## Tests

    npm test              # rules, API contract, realtime, predictions, chat and AI guards
    npm run check:ai      # uses your real AI key on a few examples
    npm run loadtest -- https://krikbuzz-live-nwus.onrender.com

The load test connects 50 fans, checks that every fan gets every ball within a second of the first, then drops one fan and checks the replay.

## AI usage log

| Date | Tool | Used for | How I checked it |
|---|---|---|---|
| 22 Dec | Claude | Auth, roles, tables, tests | Ran the tests and the server on my laptop, then checked the tables in Supabase |
| 22 Dec | Claude | Match engine, scorecard, WebSocket hub | Ran the tests, then the 50-fan load test on the live site: 0 missed balls, 508 ms at worst |
| 22 Dec | Claude | Predictions, leaderboard, chat | Ran the tests, then made a prediction and chatted on the live site |
| 23 Dec | Claude | AI commentary, "Ask the match", moderation | `check:ai` with my key. It found a timeout on a Hindi question, so the limit went from 6 to 10 seconds |
| 23 Dec | Claude | Web screens, voice, offline scorecard | Used Predict, Chat and Ask on the live site. Voice failed because my laptop had no working microphone. After fixing that, it answered by voice |
| 25 Dec | Claude | Stricter commentary check, clearer voice errors, documents | A live line said "driven for four", but the data never says which shot was played. Added a check and a test |
| 25 Dec | Claude | Chat bot, "Hear answer" and "Hear again" buttons | I tested on my iPhone: the answer was shown but not read out, so I asked for these changes |
