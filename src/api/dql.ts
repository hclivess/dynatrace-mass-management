/** Runs one DQL query: starts it, then polls until it ends (@dynatrace-sdk/client-query). */
import type { Http } from "./http";

const ROOT = "/platform/storage/query/v1";
export const MAX_RECORDS = 1000;

export type DqlRecord = Record<string, unknown>;

interface Answer {
  state: string;
  requestToken?: string;
  result?: { records?: (DqlRecord | null)[]; metadata?: { grail?: { notifications?: { message?: string }[] } } };
}

export interface DqlResult {
  records: DqlRecord[];
  notes: string[];
}

export async function runDql(http: Http, query: string, signal?: AbortSignal, wait = 1000): Promise<DqlResult> {
  const start = await http.request<Answer>("POST", `${ROOT}/query:execute`, { body: { query, requestTimeoutMilliseconds: 10_000, maxResultRecords: MAX_RECORDS }, signal });
  const token = start.requestToken;
  let answer = start;
  while (answer.state === "RUNNING" || answer.state === "NOT_STARTED") {
    if (!token) throw new Error("Dynatrace started the query but gave no token to fetch its result.");
    await new Promise((done) => setTimeout(done, wait));
    signal?.throwIfAborted();
    answer = await http.request<Answer>("GET", `${ROOT}/query:poll`, { query: { "request-token": token }, signal });
  }
  if (answer.state !== "SUCCEEDED") throw new Error(`The query ended as ${answer.state}.`);
  return {
    records: (answer.result?.records ?? []).filter((r): r is DqlRecord => r !== null),
    notes: (answer.result?.metadata?.grail?.notifications ?? []).flatMap((n) => (n.message ? [n.message] : [])),
  };
}

/** Column names over all records, in order of first appearance. */
export function columnsOf(records: DqlRecord[]): string[] {
  return [...new Set(records.flatMap((r) => Object.keys(r)))];
}

/** A cell as text, number or boolean; lists and objects as JSON. */
export function cellOf(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : JSON.stringify(value);
}
