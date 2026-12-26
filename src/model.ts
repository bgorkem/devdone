type ClauseName = "given" | "when" | "then";

type Op = "reload" | "click" | "fill" | "select" | "check";
export type Expectation = "visible" | "hidden" | "text" | "value" | "count";

/** The model names the element. The CLI does not infer it from the sentence. */
export interface ElementTarget {
  role?: string;
  name?: string;
  text?: string;
}

export interface StructuredStep {
  clause: ClauseName;
  op?: Op;
  unresolved?: boolean;
  target?: ElementTarget;
  value?: string;
  expect?: Expectation;
  expected?: string | number;
}

export interface ModelRequest {
  clause?: ClauseName;
  text?: string;
  page?: string;
  repair?: { previous: unknown; reason: string };
}

interface ModelResponse {
  json: unknown;
  tokens: number;
}

export interface ModelClient {
  complete(req: ModelRequest): Promise<ModelResponse>;
}

export class ModelFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelFailure";
  }
}

/** A 200 response the schema rejected. HTTP retries must not run again. */
class ModelRejected extends Error {}

export class Budget {
  spent = 0;
  constructor(readonly limit: number) {}
  canSpend(): boolean {
    return this.spent < this.limit;
  }
  add(tokens: number): void {
    this.spent += tokens;
  }
}

const SYSTEM = `You translate one acceptance-criteria clause into one JSON command.
The application is unknown. Name the accessible element yourself. Do not invent CSS selectors.
The user message includes the current page as an accessibility snapshot. Each line shows a role and its accessible name in quotes.
Copy that role and the full quoted name. Do not shorten a name to its first word.
A row name is often the whole row. A cell name is often one value. When the clause says a value is visible or hidden, name the smallest element for that value, such as the cell, or use {"text":"that value"} when the exact text is on the page.
Use expect "visible" or "hidden" when the clause asks whether something is visible or hidden. Use expect "text" only when the clause asks for the element's text.
Use the role printed in the snapshot. A field may be textbox, searchbox, or combobox.
The CLI only reloads, clicks, fills, selects, or checks the element you name. It has no built-in phrases.
The CLI looks up your exact role and name first. If that finds nothing, it may use one unique visible element with the same text, a containing accessible name, or the same name on a related control. Two matches stay unresolved. Still copy the snapshot name.
Then is only {"op":"check"}. Given and When may reload, click, fill, select, or check.
Return {"unresolved":true} when you cannot name the element.
If the user message includes a previous command that missed, return a corrected command for the same clause. If the element is absent, return the same check or {"unresolved":true}. Do not name a different element to force a pass.
Shapes:
{"op":"reload"}
{"op":"click","target":{"role":"button","name":"Save"}}
{"op":"fill","target":{"role":"textbox","name":"Email"},"value":"ada@example.com"}
{"op":"select","target":{"role":"combobox","name":"Size"},"value":"Large"}
{"op":"check","target":{"role":"heading","name":"Welcome"},"expect":"visible"}
{"op":"check","target":{"role":"cell","name":"Ada"},"expect":"visible"}
{"op":"check","target":{"text":"Saved"},"expect":"visible"}
{"op":"check","target":{"text":"Saved"},"expect":"hidden"}
{"op":"check","target":{"role":"textbox","name":"Email"},"expect":"value","expected":"ada@example.com"}
{"op":"check","target":{"role":"row","name":"Ada Lovelace"},"expect":"text","expected":"Ada Lovelace"}
{"op":"check","target":{"role":"row"},"expect":"count","expected":0}
JSON only. One object for this clause.`;

interface ChatModelOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  backoffMs?: number[];
}

export function createChatModel(opts: ChatModelOptions): ModelClient {
  const fetchImpl = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const backoffMs = opts.backoffMs ?? [200, 800];
  const endpoint = opts.baseUrl.replace(/\/$/, "") + "/chat/completions";

  return {
    async complete(req: ModelRequest): Promise<ModelResponse> {
      const prompt = userPrompt(req);
      let last = "model request failed";
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetchImpl(endpoint, {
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
                { role: "system", content: SYSTEM },
                { role: "user", content: prompt },
              ],
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (res.status === 429 || res.status >= 500) {
            last = `model HTTP ${res.status}`;
            if (attempt < 2) {
              await sleep(backoffMs[attempt] ?? 800);
              continue;
            }
            throw new ModelFailure(last);
          }
          if (!res.ok) throw new ModelFailure(scrub(`model HTTP ${res.status}`, opts.apiKey));
          const data = (await res.json().catch(() => null)) as {
            choices?: { message?: { content?: unknown } }[];
            usage?: { total_tokens?: number };
          } | null;
          if (!data) throw new ModelRejected("model returned invalid JSON");
          const content = data.choices?.[0]?.message?.content;
          const json = parseModelContent(content);
          if (json === null) throw new ModelRejected("model returned invalid JSON");
          const tokens =
            typeof data.usage?.total_tokens === "number"
              ? data.usage.total_tokens
              : Math.max(1, Math.ceil((prompt.length + JSON.stringify(json).length) / 4));
          return { json, tokens };
        } catch (err) {
          if (err instanceof ModelRejected) throw new ModelFailure(scrub(err.message, opts.apiKey));
          if (err instanceof ModelFailure && !/HTTP 429|HTTP 5/.test(err.message)) throw err;
          last = scrub(err instanceof Error ? err.message : "model request failed", opts.apiKey);
          if (attempt < 2) {
            await sleep(backoffMs[attempt] ?? 800);
            continue;
          }
          throw new ModelFailure(last);
        }
      }
      throw new ModelFailure(scrub(last, opts.apiKey));
    },
  };
}

export function modelFromEnv(env: NodeJS.ProcessEnv = process.env): ModelClient | undefined {
  const apiKey = env.DEVDONE_MODEL_API_KEY?.trim();
  if (!apiKey) return undefined;
  return createChatModel({
    apiKey,
    baseUrl: env.DEVDONE_MODEL_BASE_URL?.trim() || "https://api.openai.com/v1",
    model: modelNameFromEnv(env),
  });
}

/** Verifier model name. Default `gpt-4o-mini`. */
export function modelNameFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env.DEVDONE_MODEL?.trim() || "gpt-4o-mini";
}

/** Optional builder model from `DEVDONE_BUILDER_MODEL`. Empty values are treated as unset. */
export function builderModelFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = env.DEVDONE_BUILDER_MODEL?.trim();
  return raw || undefined;
}

export const DEFAULT_BUDGET_TOKENS = 32000;

export function budgetFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.DEVDONE_MODEL_BUDGET_TOKENS?.trim();
  if (!raw) return DEFAULT_BUDGET_TOKENS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_BUDGET_TOKENS;
  return n;
}

const ACTIONS: ReadonlySet<Op> = new Set(["reload", "click", "fill", "select", "check"]);

/** Then can only check the element the model named. It cannot change the page. */
function fitsClause(clause: ClauseName, op: Op): boolean {
  if (clause === "then") return op === "check";
  return ACTIONS.has(op);
}

export function asStep(value: unknown, clause: ClauseName): StructuredStep | null {
  const unwrapped = unwrapStep(value);
  if (!unwrapped || typeof unwrapped !== "object") return null;
  const record = unwrapped as Record<string, unknown>;
  if (record.unresolved === true && typeof record.op !== "string") return { clause, unresolved: true };
  const op = typeof record.op === "string" ? record.op.toLowerCase() : "";
  if (!isOp(op) || !fitsClause(clause, op)) return null;
  const step: StructuredStep = { clause, op };
  if (op === "reload") return step;
  const target = readTarget(record.target);
  if (!target) return null;
  step.target = target;
  if (op === "click") return target.role ? step : null;
  if (op === "fill" || op === "select") {
    if (!target.role || typeof record.value !== "string") return null;
    step.value = record.value;
    return step;
  }
  const expect = typeof record.expect === "string" ? record.expect.toLowerCase() : "";
  if (!isExpectation(expect)) return null;
  step.expect = expect;
  if (expect === "visible" || expect === "hidden") return step;
  if (expect === "count") {
    const expected = asNumber(record.expected);
    if (expected === undefined) return null;
    step.expected = expected;
    return step;
  }
  if (typeof record.expected !== "string") return null;
  step.expected = record.expected;
  return step;
}

function parseModelContent(content: unknown): unknown {
  if (content && typeof content === "object") return content;
  if (typeof content !== "string") return null;
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function userPrompt(req: ModelRequest): string {
  const lines = [
    `Clause: ${req.clause ?? ""}`,
    `Text: ${req.text ?? ""}`,
    "Page:",
    req.page ?? "",
  ];
  if (req.repair) {
    lines.push(
      `Previous command: ${JSON.stringify(req.repair.previous)}`,
      `That command failed: ${req.repair.reason}`,
      "Return a corrected command for the same clause. Copy the role and full accessible name from the page.",
    );
  }
  return lines.join("\n");
}

function unwrapStep(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (typeof record.op === "string" || record.unresolved === true) return value;
  for (const key of ["step", "result", "action"]) {
    const inner = record[key];
    if (inner && typeof inner === "object" && !Array.isArray(inner)) return inner;
  }
  return value;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !/\d/.test(value)) return undefined;
  const parsed = Number(value.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readTarget(value: unknown): ElementTarget | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const target: ElementTarget = {};
  if (typeof record.role === "string" && record.role.trim()) target.role = record.role.trim();
  if (typeof record.name === "string") target.name = record.name;
  if (typeof record.text === "string" && record.text.trim()) target.text = record.text;
  return target.role || target.text ? target : undefined;
}

function isOp(value: string): value is Op {
  return value === "reload" || value === "click" || value === "fill" || value === "select" || value === "check";
}

function isExpectation(value: string): value is Expectation {
  return value === "visible" || value === "hidden" || value === "text" || value === "value" || value === "count";
}

function scrub(message: string, secret: string): string {
  if (!secret) return message;
  return message.split(secret).join("[redacted]");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
