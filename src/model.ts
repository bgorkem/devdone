export type ClauseName = "given" | "when" | "then";

export type StepIntent =
  | "add-item"
  | "click"
  | "fill"
  | "reload"
  | "text-visible"
  | "number-equals"
  | "row-count"
  | "row-contains"
  | "noop";

export interface StructuredStep {
  clause: ClauseName;
  intent: StepIntent;
  unresolved?: boolean;
  item?: { name?: string; value?: number; unit?: string };
  target?: { purpose?: string; name?: string };
  fields?: { value?: { purpose: string }; name?: { purpose: string } };
  value?: string;
  expected?: string | number;
}

export interface ModelCandidate {
  index: number;
  role: string;
  name: string;
  inputType: string;
  tag: string;
}

export interface ModelRequest {
  kind: "parse" | "disambiguate";
  clause?: ClauseName;
  text?: string;
  purpose?: string;
  candidates?: ModelCandidate[];
}

export interface ModelResponse {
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

const SYSTEM = `You translate one acceptance-criteria clause into one JSON object.
The application is unknown. Do not invent selectors or field labels.
Given and When are actions only: add-item, click, fill, reload.
Then is an assertion only: text-visible, number-equals, row-count, row-contains.
Return {"unresolved":true} for anything else. Do not return a no-op.
Shapes:
{"intent":"add-item","item":{"name":"widget","value":2,"unit":"item"},"fields":{"value":{"purpose":"value-field"},"name":{"purpose":"name-field"}},"target":{"purpose":"submit-add"}}
{"intent":"click","target":{"name":"Save"}}
{"intent":"fill","value":"widget","target":{"purpose":"name-field"}}
{"intent":"reload"}
{"intent":"text-visible","expected":"Saved"}
{"intent":"number-equals","expected":2,"target":{"purpose":"total"}}
{"intent":"row-count","expected":0,"target":{"purpose":"list"}}
{"intent":"row-contains","expected":"widget","target":{"purpose":"list"}}
JSON only.`;

export interface ChatModelOptions {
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
    model: env.DEVDONE_MODEL?.trim() || "gpt-4o-mini",
  });
}

export function budgetFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.DEVDONE_MODEL_BUDGET_TOKENS?.trim();
  if (!raw) return 8000;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 8000;
  return n;
}

const ACTIONS: ReadonlySet<StepIntent> = new Set(["add-item", "click", "fill", "reload"]);
const ASSERTIONS: ReadonlySet<StepIntent> = new Set(["text-visible", "number-equals", "row-count", "row-contains"]);

/** Actions belong on Given or When. Assertions belong on Then. A no-op is not proof. */
export function fitsClause(clause: ClauseName, intent: StepIntent): boolean {
  if (intent === "noop") return false;
  if (clause === "then") return ASSERTIONS.has(intent);
  return ACTIONS.has(intent);
}

export function asStep(value: unknown, clause: ClauseName): StructuredStep | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.unresolved === true) return { clause, intent: "noop", unresolved: true };
  const intent = record.intent;
  if (typeof intent !== "string" || !isIntent(intent) || !fitsClause(clause, intent)) return null;
  const step: StructuredStep = { clause, intent };
  if (intent === "reload") return step;
  if (intent === "add-item") {
    const item = record.item as Record<string, unknown> | undefined;
    if (!item || typeof item.value !== "number" || !Number.isFinite(item.value)) return null;
    step.item = {
      value: item.value,
      ...(typeof item.name === "string" ? { name: item.name } : {}),
      ...(typeof item.unit === "string" ? { unit: item.unit } : {}),
    };
    step.fields = readFields(record.fields);
    step.target = readTarget(record.target);
    return step;
  }
  if (intent === "click") {
    step.target = readTarget(record.target);
    if (!step.target?.name && !step.target?.purpose) return null;
    return step;
  }
  if (intent === "fill") {
    if (typeof record.value !== "string") return null;
    step.value = record.value;
    step.target = readTarget(record.target);
    if (!step.target?.purpose && !step.target?.name) return null;
    return step;
  }
  if (intent === "text-visible" || intent === "row-contains") {
    if (typeof record.expected !== "string") return null;
    step.expected = record.expected;
    step.target = readTarget(record.target);
    return step;
  }
  if (intent === "number-equals" || intent === "row-count") {
    if (typeof record.expected !== "number" || !Number.isFinite(record.expected)) return null;
    step.expected = record.expected;
    step.target = readTarget(record.target);
    return step;
  }
  return null;
}

export function chosenIndex(value: unknown, length: number): number | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.unresolved === true) return null;
  const index = record.index;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= length) return null;
  return index;
}

export function parseModelContent(content: unknown): unknown {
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
  if (req.kind === "disambiguate") {
    const lines = (req.candidates ?? []).map(
      (candidate) =>
        `${candidate.index}. role=${candidate.role} name=${JSON.stringify(candidate.name)} type=${candidate.inputType} tag=${candidate.tag}`,
    );
    return `Purpose: ${req.purpose ?? ""}\nPick the one control that serves this purpose. Reply {"index": <number>} or {"unresolved": true}.\n${lines.join("\n")}`;
  }
  return `Clause: ${req.clause ?? ""}\nText: ${req.text ?? ""}`;
}

function readTarget(value: unknown): StructuredStep["target"] {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const target: NonNullable<StructuredStep["target"]> = {};
  if (typeof record.purpose === "string") target.purpose = record.purpose;
  if (typeof record.name === "string") target.name = record.name;
  return target.purpose || target.name ? target : undefined;
}

function readFields(value: unknown): StructuredStep["fields"] {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const fields: NonNullable<StructuredStep["fields"]> = {};
  for (const key of ["value", "name"] as const) {
    const field = record[key];
    if (field && typeof field === "object" && typeof (field as { purpose?: unknown }).purpose === "string") {
      fields[key] = { purpose: (field as { purpose: string }).purpose };
    }
  }
  return fields.value || fields.name ? fields : undefined;
}

function isIntent(value: string): value is StepIntent {
  return (
    value === "add-item" ||
    value === "click" ||
    value === "fill" ||
    value === "reload" ||
    value === "text-visible" ||
    value === "number-equals" ||
    value === "row-count" ||
    value === "row-contains" ||
    value === "noop"
  );
}

function scrub(message: string, secret: string): string {
  if (!secret) return message;
  return message.split(secret).join("[redacted]");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
