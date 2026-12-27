import type { Request, ProviderCall } from "./protocol.js";

/** One provider invocation. Unknown usage keeps the full reservation charged. */
export interface Attempt {
  role: Request["role"];
  status?: number;
  reserved: number;
  charged: number;
  usageKnown: boolean;
}

/**
 * Share request, usage and time limits across a trial.
 * The clock starts at construction. Planning and navigation use the same
 * instance so earlier work and retries count toward the same limits.
 */
export class Budget {
  readonly attempts: Attempt[] = [];
  readonly signal: AbortSignal;
  private remaining: number;

  /**
   * @param requests Maximum provider attempts, including retries.
   * @param tokens Usage allowance shared across roles.
   * @param timeoutMs Lifetime of this budget in milliseconds.
   * @param signal Optional caller cancellation in addition to the deadline.
   * @param estimate Optional wire-level reservation including prompts and output tokens.
   */
  constructor(readonly requests = 24, tokens = 500_000, timeoutMs = 60_000, signal?: AbortSignal,
    private readonly estimate?: (request: Request) => number) {
    if (![requests, tokens, timeoutMs].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Invalid limits");
    this.remaining = tokens;
    const deadline = AbortSignal.timeout(timeoutMs);
    this.signal = signal ? AbortSignal.any([deadline, signal]) : deadline;
  }

  /**
   * Request a decision from an injected provider and parse its JSON response.
   *
   * Each attempt reserves the serialized input size plus the response limit.
   * Reported usage releases unused capacity. An interrupted call keeps its
   * reservation because the provider may have processed it.
   *
   * @param send Provider that receives a request copy and abort signal.
   * @param request Role-specific input for this decision.
   * @returns Parsed JSON. The caller still validates the plan or proposal.
   * @throws On cancellation, exhaustion, invalid usage, malformed output or provider
   *   failure. Only HTTP 429 and 5xx responses trigger retries, up to three attempts total.
   */
  async ask(send: ProviderCall, request: Request): Promise<unknown> {
    const outputLimit = request.role === "planner" ? 32_768 : 4096;
    const reserve = this.estimate?.(request) ?? (Buffer.byteLength(JSON.stringify(request)) + outputLimit);
    if (!Number.isSafeInteger(reserve) || reserve < 1) throw new Error("Invalid reservation");
    for (let n = 0; n < 3; n++) {
      this.signal.throwIfAborted();
      if (this.attempts.length >= this.requests || this.remaining < reserve) throw new Error("Budget exhausted");
      const attempt: Attempt = { role: request.role, reserved: reserve, charged: reserve, usageKnown: false };
      this.remaining -= reserve;
      this.attempts.push(attempt);
      const signal = this.signal;
      let cancel!: () => void;
      const aborted = new Promise<never>((_, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener("abort", cancel, { once: true });
      });
      try {
        const response = await Promise.race([send(structuredClone(request), signal), aborted]);
        signal.throwIfAborted();
        const { status, tokens, body } = response;
        attempt.status = status;
        if (tokens !== undefined) {
          if (!Number.isSafeInteger(tokens) || tokens < 0 || tokens > reserve) throw new Error("Invalid usage");
          attempt.charged = tokens;
          attempt.usageKnown = true;
          this.remaining += reserve - tokens;
        }
        if (status === 429 || (status >= 500 && status <= 599)) continue;
        if (status !== 200 || typeof body !== "string" || Buffer.byteLength(body) > outputLimit) {
          throw new Error("Invalid provider response");
        }
        return JSON.parse(body);
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    }
    throw new Error("Provider retries exhausted");
  }
}
