# Architecture

One Node.js process serves the API, the WebSocket feed and the built React screens. Postgres stores everything that must survive a restart. Gemini writes commentary, sorts questions and moderates chat, but the match never waits for it.

```mermaid
flowchart LR
  subgraph Fan
    UI[React screens]
  end
  subgraph Server[Node.js on Render]
    API[Express API]
    Hub[WebSocket hub]
    Engine[Match engine]
    Writer[Commentary writer]
  end
  DB[(Postgres on Supabase)]
  AI[Gemini Flash-Lite]

  UI -- login, predict, chat, ask --> API
  Hub -- balls, score, chat, leaderboard --> UI
  Engine -- 1. save the ball --> DB
  Engine -- 2. publish --> Hub
  API -- chat messages --> Hub
  API --> DB
  API -- sort question, moderate --> AI
  Writer -- a whole match at a time --> AI
  Writer -- stored lines --> DB
```

| File | Job |
|---|---|
| `src/game.ts` | Cricket rules, scorecard and the scripted matches. Pure functions |
| `src/engine.ts` | Bowls one ball every 2.5 seconds: save, publish, score predictions |
| `src/hub.ts` | WebSocket connections, replay and heartbeat |
| `src/predictions.ts` | Locking, scoring and the leaderboard |
| `src/chat.ts` | Chat, rate limits and moderation |
| `src/bot.ts` | Replies to every chat message from the scorecard |
| `src/commentary.ts` | Writes commentary ahead of time and checks every line |
| `src/ask.ts` | Turns a question into a topic, then answers from the balls |
| `src/auth.ts` | Signup, login and roles |
| `web/src/useMatch.ts` | Keeps the page in step with the server |

## Data model

| Table | Key | Why |
|---|---|---|
| `users` | `id`, unique `email` | `role` is `fan` or `admin`. Signup never reads a role from the request |
| `matches` | `id` | The demo match is `demo` |
| `balls` | `(match_id, seq)` | Two balls can never share a `seq` |
| `predictions` | `(match_id, user_id, loop, innings, over)` | One prediction per fan per over, even if two requests race |
| `chat_messages` | `id` | Only messages that passed moderation. `bot` marks a reply from Match Bot |
| `commentary` | `(script, position)` | One AI line for each ball of each scripted match |

`loop` counts how many times the demo has restarted. `seq` never resets, so a fan can reconnect across a restart. The score is never stored: it is always worked out from the balls, so the two cannot disagree.

## How the hard parts work

**A reconnecting fan misses nothing.** The browser remembers the last `seq` it saw and sends it when it reconnects. The server sends every later ball, then adds the fan to the live room. Both happen in one step with no `await` between them, so no ball can arrive in the gap. If a network blocks WebSockets, the page fetches missed balls over HTTP every few seconds instead.

**A ball is saved before it is sent.** Nobody sees a ball that a reconnect could not find. If the save fails, the same ball is tried again.

**An over cannot start during a prediction.** Saving a prediction and bowling a ball go through one queue in the engine, one at a time. The database checks again: the insert is refused if the over already has a ball.

**The AI cannot invent a stat.**
- *Ask the match:* the AI only picks a topic, such as "top scorer". Our code calculates the answer from the stored balls. If the data has no answer, it says so.
- *Match Bot in chat:* works the same way. The AI only sorts the message, our code writes the reply, and it never repeats what a fan typed.
- *Commentary:* the AI sees only the bowler, the batter and what happened. Every line is then checked, and rejected if it has a wrong number, another player, a shot, a fielding position or a way of getting out.

**The feed never waits for the AI.** The demo rotates through 20 scripted matches, so commentary is written a match at a time in the background and reused. A plain line is used until the AI line exists. If the AI is down, chat uses the word filter alone and Ask uses keywords.

## Trade-offs

| Choice | Gain | Cost |
|---|---|---|
| One process, no Redis | Simple, free, no ordering problems between servers | One machine's limits. Rate limits reset on restart |
| 20 fixed matches, 5 overs a side | About 20 AI requests instead of one per ball | The same match comes round roughly once an hour, so a patient fan could learn the results |
| Keep only the newest 2,000 balls | Stays inside a free database | A fan away for more than about 80 minutes gets the newest balls, not all of them |
| Role read from the database on every request | Removing an admin works at once | One extra small query per request |
| Chat stays open if AI moderation fails | Chat never goes down with the AI | Subtle abuse can get through while the AI is unavailable |
| Free hosting with an uptime ping | No cost | Little CPU, and a short break during each deploy |

## What breaks first at 100,000 fans

These are estimates, not measurements. The largest test so far is 50 fans.

1. **The single process, first.** 100,000 open connections need far more memory than the 512 MB we have. Each ball also means 200,000 sends (a ball and a score to everyone) every 2.5 seconds from one CPU.
2. **Reconnect storms.** A restart makes everyone reconnect and ask for a replay together. The browser already waits a random extra moment, but that is not enough at this size.
3. **Chat.** Every message and its bot reply go to every fan, so traffic grows with fans times messages.
4. **Predictions.** Most fans predict in the few seconds before an over, and they share one queue with the match.

**The fix, in order:**
1. Run the match engine once, as its own service, publishing each ball to Redis.
2. Run many WebSocket hubs behind a load balancer, all subscribed to Redis. Each keeps recent balls in memory for replay. This is requirement G1.
3. Send small score changes instead of the whole score.
4. Split chat into rooms and send messages in batches.
5. Take predictions out of the match queue: lock by the over's start time, and keep the leaderboard in a Redis sorted set.

The server already copes with two copies running for a moment during a deploy. If both bowl the same `seq`, the primary key lets one win, and the other reads that ball from the database.
