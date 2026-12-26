import { randomUUID } from "node:crypto";
import type { Actual, Contract, Action } from "./contracts.js";

export const windowMs = 250;
export const quietMs = 50;

/**
 * An intent precedes dispatch. A receipt records that the browser operation
 * returned. Samples capture the resulting state, and a settled event identifies
 * the two observations used to evaluate a checkpoint.
 */
export type Payload =
  | { type: "start"; build: string }
  | { type: "intent"; stage: string; action: Action }
  | { type: "receipt"; stage: string; intent: number }
  | { type: "sample"; stage: string; generation: number; values: Actual[] }
  | { type: "settled"; stage: string; samples: number[] }
  | { type: "stop"; reason: "complete" | "finish" | "blocked" | "unstable" | "error"; detail: string };

/** An entry ordered by sequence number, with elapsed milliseconds since journal creation. */
export interface Event {
  attempt: string;
  contract: string;
  seq: number;
  ms: number;
  payload: Payload;
}

/**
 * Create an in-memory record for one attempt in a fresh browser context.
 *
 * @param contract Digest identifying the committed checks or autonomous trial policy.
 * @returns The ordered events and an append function. Start a new journal for
 *   each attempt so the evaluator can reject evidence mixed across runs.
 */
export function journal(contract: Pick<Contract, "digest">) {
  const attempt = randomUUID();
  const started = performance.now();
  const events: Event[] = [];
  /** Copy the payload and return its one-based sequence number for later evidence references. */
  function append(payload: Payload) {
    const seq = events.length + 1;
    events.push({ attempt, contract: contract.digest, seq,
      ms: Math.floor(performance.now() - started), payload: structuredClone(payload) });
    return seq;
  }
  return { events, append };
}
