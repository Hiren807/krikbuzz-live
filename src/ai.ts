// The only file that talks to the AI. Everything else receives an `Ai` function, so tests use a fake.

export interface AiRequest {
  instructions: string;
  input: string;
  schema: object; // JSON schema the reply must follow
  timeoutMs: number;
}
export type Ai = (request: AiRequest) => Promise<unknown>;

const PAUSE_MS = 60_000;

export function gemini(apiKey: string, model = "gemini-3.5-flash-lite", send: typeof fetch = fetch): Ai {
  let pausedUntil = 0;

  return async ({ instructions, input, schema, timeoutMs }) => {
    // After "too many requests", stop asking for a minute. Callers fall back at once, without waiting.
    if (Date.now() < pausedUntil) throw new Error("AI is paused after hitting its limit");

    const res = await send(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: "user", parts: [{ text: input }] }],
        generationConfig: {
          thinkingConfig: { thinkingLevel: "minimal" },
          responseFormat: { text: { mimeType: "APPLICATION_JSON", schema } },
        },
      }),
    });
    if (res.status === 429) pausedUntil = Date.now() + PAUSE_MS;
    if (!res.ok) throw new Error(`AI answered ${res.status}: ${(await res.text()).replace(/\s+/g, " ").slice(0, 200)}`);

    const reply = (await res.json()) as any;
    const parts: any[] = reply.candidates?.[0]?.content?.parts ?? [];
    return JSON.parse(parts.filter((p) => !p.thought).map((p) => p.text ?? "").join(""));
  };
}
