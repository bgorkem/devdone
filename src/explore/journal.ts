import { randomUUID } from "node:crypto";
import type { Actual, Contract, Action } from "./contracts.js";

export const windowMs = 250;
export const quietMs = 50;

export type Payload =
  | { type: "start"; build: string }
  | { type: "intent"; stage: string; action: Action }
  | { type: "receipt"; stage: string; intent: number }
  | { type: "sample"; stage: string; generation: number; values: Actual[] }
  | { type: "settled"; stage: string; samples: number[] }
  | { type: "stop"; reason: "complete" | "finish" | "blocked" | "unstable" | "error"; detail: string };

export interface Event {
  attempt: string;
  contract: string;
  seq: number;
  ms: number;
  payload: Payload;
}

// Each attempt owns exactly one fresh context and document. No reload or
// cross-attempt reuse is allowed in this offline harness.
export function journal(contract: Contract) {
  const attempt = randomUUID();
  const started = performance.now();
  const events: Event[] = [];
  function append(payload: Payload) {
    const seq = events.length + 1;
    events.push({ attempt, contract: contract.digest, seq,
      ms: Math.floor(performance.now() - started), payload: structuredClone(payload) });
    return seq;
  }
  return { events, append };
}
