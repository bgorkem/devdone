/** Chat client configuration. Tests can inject fetch and override retry delays. */
export interface ChatModelOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  backoffMs?: number[];
}

/**
 * Configure the existing verification client's chat endpoint.
 *
 * @param opts Provider credentials, endpoint, model and optional request settings.
 * @returns A function that sends one system message and user prompt per call.
 *   The caller inspects the HTTP response, validates the JSON and handles retries.
 *   Network errors and timeouts reject the returned function's promise.
 */
export function chatTransport(opts: ChatModelOptions) {
  const fetchImpl = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const endpoint = opts.baseUrl.replace(/\/$/, "") + "/chat/completions";

  return (system: string, prompt: string) => fetchImpl(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: opts.model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
}
