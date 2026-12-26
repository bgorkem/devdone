import { exactKeys, type Action } from "./contracts.js";
import type { Source } from "./source.js";

/** Operation names the planner can use before fixture-specific choices are available. */
export const capabilities = {
  actions: ["click", "fill", "select"],
  reads: ["text", "value", "selectedLabel", "pressed", "rowCount", "rowContains", "rowAbsent"],
} as const;

/**
 * Inputs for one provider decision. Only the navigator sees a committed goal.
 * The planner receives no browser state. The autonomous agent receives observations
 * it can cite in a prediction without access to the planned checks.
 */
export type Request =
  | { role: "planner"; source: Source; capabilities: typeof capabilities }
  | { role: "navigator"; source: Source; snapshot: string; candidates: Candidate[]; goal: Action }
  | { role: "autonomous"; source: Source; snapshot: string; candidates: Candidate[];
      observation: number; rows: string[][] | null };

interface Candidate {
  id: string;
  action: Action;
}

/** An agent's interpretation and the observation sequence numbers it cites. Kept separate from evaluated claims. */
export interface Prediction {
  text: string;
  evidence: number[];
}

/**
 * The agent proposed an action the runner cannot authorize. The reply may
 * have unexpected fields, refer to an expired candidate, request the wrong
 * operation or change the committed goal.
 *
 * Runners stop as `blocked` before dispatching the proposed action.
 * Provider connection failures and timeouts stop the runner as `error`.
 */
export class InvalidProposal extends Error {}

/** Injected offline provider returning raw JSON text and optional usage for one attempt. */
export type ProviderCall = (request: Request, signal: AbortSignal) => Promise<{
  status: number; body: string; tokens?: number;
}>;

/**
 * Resolve a reply against the choices issued for this observation.
 *
 * @param request Navigation or autonomous request with fresh candidate IDs.
 * @param reply Untrusted JSON containing a stop request or an operation and candidate ID.
 * @returns The runner's original action, or `undefined` when the agent finishes.
 *   The caller still checks the goal, consumes permission and verifies the live control.
 * @throws {@link InvalidProposal} for extra fields, expired IDs or an operation
 *   that differs from the selected candidate.
 */
export function select(request: Exclude<Request, { role: "planner" }>, reply: unknown) {
  if (exactKeys(reply, ["op"]) && (reply as { op: string }).op === "finish") return undefined;
  if (!exactKeys(reply, ["op", "candidate"])) throw new InvalidProposal("Invalid proposal");
  const { op, candidate } = reply as { op: string; candidate: string };
  const choice = request.candidates.find(c => c.id === candidate && c.action.op === op);
  if (!choice) throw new InvalidProposal("Unknown or expired candidate");
  return choice.action;
}
