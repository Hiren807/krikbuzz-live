import { answer, type Query } from "./ask.js";
import type { Ball } from "./game.js";

// Replies to one chat message. Like Ask, the AI only sorts the message into a topic. The words and
// the numbers come from this code and the stored balls, so the bot cannot invent a stat, and it
// never repeats what a fan wrote.
export function botReply(name: string, text: string, query: Query, balls: Ball[]): string {
  return `@${name} ${query.topic === "unanswerable" ? smallTalk(text, balls) : answer(query, balls)}`;
}

// For messages that are not a question about the scorecard: say something friendly, then a real fact.
function smallTalk(text: string, balls: Ball[]): string {
  const has = (pattern: RegExp) => pattern.test(text.toLowerCase());
  const fact = (topic: "score" | "last_ball") => answer({ topic, player: "none", team: "none", over: 0 }, balls);
  if (has(/^(hi+|hello+|hey+|namaste|good (morning|afternoon|evening))\b/)) return `Hello! ${fact("score")}`;
  if (has(/\b(thanks?|thank you|thx|dhanyavaad|shukriya)\b/)) return "You're welcome! Ask me about any player, over or score.";
  if (has(/\b(will|predict|going to|gonna|jeetega|jeetegi)\b/)) return `I can't see the future, but here is the match so far. ${fact("score")}`;
  if (has(/\?|^(who|when|where|why|which|kaun|kab|kaise)\b/)) {
    return `I only know this match's scorecard, and that isn't in it. ${fact("score")}`;
  }
  return `Thanks for joining in! ${fact("last_ball")}`;
}
