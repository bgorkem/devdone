/** The entire run shares one chat. Images are included only on explicit screenshot requests. */
export type Message = { role: "system" | "user" | "assistant"; content: string |
  ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[] };

/** A safe diagnostic for the report. Never construct one from raw page or provider text. */
export class Stop extends Error {}

/** Fail before any external request on an ambiguous or missing limit. */
function positive(value: string | undefined, max: number) {
  if (!value || !/^[1-9]\d*$/.test(value) || Number(value) > max) throw new Stop("Invalid budget configuration");
  return Number(value);
}

/** Bound the decoded response even when the server sends chunked or compressed content. */
async function readReply(response: Response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Stop("Provider HTTP " + response.status);
  }
  const reader = response.body.getReader();
  let size = 0;
  const chunks = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 256 * 1024) {
      await reader.cancel();
      throw new Stop("Provider response too large");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Create a run-scoped Chat Completions client. Reserve the serialized text byte count
 * plus output and image allowances before each call. Unknown usage keeps the full
 * reservation. One USD per million tokens equals one microdollar per token.
 */
export function createModel(env: NodeJS.ProcessEnv) {
  const key = env.DEVDONE_MODEL_API_KEY?.trim();
  const name = env.DEVDONE_MODEL?.trim();
  if (!key || !name) throw new Stop("Set DEVDONE_MODEL_API_KEY and DEVDONE_MODEL");
  const url = new URL(env.DEVDONE_MODEL_BASE_URL || "https://api.openai.com/v1");
  const mock = url.protocol === "http:" && url.hostname === "127.0.0.1" && key === "local";
  if ((!mock && url.protocol !== "https:") || url.username || url.password || url.search || url.hash)
    throw new Stop("Invalid provider URL");
  url.pathname = url.pathname.replace(/\/$/, "") + "/chat/completions";
  const rate = positive(env.DEVDONE_EXPLORE_USD_PER_MILLION, 100000);
  const cents = positive(env.DEVDONE_EXPLORE_MAX_CENTS, 100000);
  const tokens = positive(env.DEVDONE_MODEL_BUDGET_TOKENS ?? "200000", 1000000);
  const limits = { rate, cents, tokens: Math.min(tokens, Math.floor(cents * 10000 / rate)), requests: 40, timeoutMs: 300000 };
  const usage = { requests: 0, inputTokens: 0, outputTokens: 0, unknown: 0, chargedTokens: 0, estimatedMicroUsd: 0, modelMs: 0 };
  return { name, limits, usage,
    /** Send one decision request. Interrupted requests remain charged and never retry automatically. */
    async ask(messages: Message[], signal: AbortSignal): Promise<string> {
      signal.throwIfAborted();
      const body = { model: name, messages, response_format: { type: "json_object" }, max_completion_tokens: 4096 };
      const reserve = Buffer.byteLength(JSON.stringify(body, (k,v) => k === "image_url" ? " ".repeat(4096) : v)) + 4352;
      if (usage.requests >= limits.requests) throw new Stop("Request limit reached (" + limits.requests + ")");
      if (usage.chargedTokens + reserve > limits.tokens)
        throw new Stop("Budget exhausted. Charged " + usage.chargedTokens + " tokens, next request reserves " +
          reserve + ", effective limit " + limits.tokens + " (" + cents + " cents at $" + rate +
          "/million, configured token cap " + tokens + ").");
      const start = performance.now();
      usage.requests++;
      usage.chargedTokens += reserve;
      usage.unknown++;
      try {
        const result = await readReply(await fetch(url, { method: "POST", redirect: "error", signal,
          headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
        const { prompt_tokens: input, completion_tokens: output, total_tokens: total } = result.usage ?? {};
        if ([input, output, total].every(n => Number.isSafeInteger(n) && n >= 0) && total === input + output && total > 0) {
          usage.inputTokens += input;
          usage.outputTokens += output;
          usage.unknown--;
          usage.chargedTokens += total - reserve;
          if (total > reserve) throw new Stop("Reported usage exceeded reservation");
        }
        const choice = result.choices?.[0];
        if (choice?.finish_reason !== "stop" || typeof choice.message?.content !== "string")
          throw new Stop("Incomplete model response");
        return choice.message.content;
      } catch (error) {
        if (error instanceof Stop) throw error;
        throw new Stop("Provider request failed");
      } finally {
        usage.modelMs += Math.round(performance.now() - start);
        usage.estimatedMicroUsd = usage.chargedTokens * rate;
      }
    },
  };
}
