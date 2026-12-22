/**
 * Workflows (Dynatrace AutomationEngine) through the Platform API: list, run, activate or
 * deactivate, export, import, copy to other environments, move to trash, and their executions.
 *
 * Paths, fields and query names come from Dynatrace's generated client
 * `@dynatrace-sdk/client-automation` 8.10.0 (types/index.d.ts and esm/index.js):
 * - list: GET /workflows with `limit`/`offset`, answer `{ count, results }`
 * - run: POST /workflows/{id}/run with `{ input?, params? }`, answer an Execution
 * - activate: PATCH /workflows/{id} with `{ isDeployed }`
 * - owner and visibility: PATCH /workflows/{id} with `{ owner, ownerType, isPrivate }`
 * - every call takes `adminAccess=true` (Workflow admin mode), which needs automation:workflows:admin
 * - export: GET /workflows/{id}/export, a WorkflowExport (no isDeployed, no modification info)
 * - create: POST /workflows with a WorkflowCreate (`id` optional)
 * - trash: DELETE /workflows/{id}?trash=true (without it the delete is permanent)
 * - executions: GET /executions with `workflow`, `startedAt__gte`, `limit`, answer `{ count, results }`
 */
import type { Http } from "./http";
import { MAX_PAGES } from "./http";

const ROOT = "/platform/automation/v1";
const PAGE = 100;

export type ExecutionState = "CANCELLED" | "ERROR" | "PAUSED" | "RUNNING" | "SUCCESS" | "UNKNOWN";

export interface Execution {
  id: string;
  workflow: string;
  title: string;
  state: ExecutionState;
  stateInfo?: string | null;
  startedAt?: string;
  endedAt?: string | null;
  triggerType: string;
  user?: string | null;
}

export interface Workflow {
  id: string;
  title: string;
  description?: string;
  isDeployed?: boolean;
  owner?: string;
  ownerType?: "USER" | "GROUP";
  isPrivate?: boolean;
  triggerType: string;
  type?: "STANDARD" | "SIMPLE";
  lastExecution: Execution | null;
  modificationInfo?: { lastModifiedBy: string | null; lastModifiedTime: string };
}

/** What GET /workflows/{id}/export returns and POST /workflows takes back. */
export type WorkflowExport = Record<string, unknown> & { title: string; id?: string };

interface List<T> {
  count?: number;
  results?: T[];
}

/** Every workflow the token may see, page by page; `truncated` when the page cap was hit. */
export async function listWorkflows(http: Http, signal?: AbortSignal): Promise<{ items: Workflow[]; truncated: boolean }> {
  const items: Workflow[] = [];
  for (let n = 0; n < MAX_PAGES; n++) {
    const page = await http.get<List<Workflow>>(`${ROOT}/workflows`, { limit: PAGE, offset: items.length }, signal);
    const chunk = page.results ?? [];
    items.push(...chunk);
    if (!chunk.length || items.length >= (page.count ?? 0)) return { items, truncated: false };
  }
  return { items, truncated: true };
}

/** Executions started since `since` (ms), optionally of one workflow, newest first. */
export async function listExecutions(http: Http, since: number, workflow?: string, signal?: AbortSignal, limit = 200): Promise<Execution[]> {
  const page = await http.get<List<Execution>>(`${ROOT}/executions`, { startedAt__gte: new Date(since).toISOString(), workflow, limit }, signal);
  return [...(page.results ?? [])].sort((a, b) => startedMs(b) - startedMs(a));
}

export function startedMs(e: Pick<Execution, "startedAt">): number {
  const ms = e.startedAt ? Date.parse(e.startedAt) : NaN;
  return Number.isNaN(ms) ? 0 : ms;
}

/** Seconds between start and end, or null while it runs or when either is missing. */
export function durationSeconds(e: Pick<Execution, "startedAt" | "endedAt">): number | null {
  if (!e.startedAt || !e.endedAt) return null;
  const s = (Date.parse(e.endedAt) - Date.parse(e.startedAt)) / 1000;
  return Number.isFinite(s) && s >= 0 ? Math.round(s) : null;
}

export function runWorkflow(http: Http, id: string): Promise<Execution> {
  return http.post<Execution>(`${ROOT}/workflows/${encodeURIComponent(id)}/run`, {});
}

export function setDeployed(http: Http, id: string, isDeployed: boolean): Promise<Workflow> {
  return http.request<Workflow>("PATCH", `${ROOT}/workflows/${encodeURIComponent(id)}`, { body: { isDeployed } });
}

export type Access = Partial<Pick<Workflow, "owner" | "ownerType" | "isPrivate">>;

export function setAccess(http: Http, id: string, access: Access): Promise<Workflow> {
  return http.request<Workflow>("PATCH", `${ROOT}/workflows/${encodeURIComponent(id)}`, { body: access });
}

/** Workflows the change would alter, each with only the fields that differ, and a line for the preview. */
export function planAccess(workflows: Workflow[], wanted: Access): { workflow: Workflow; change: Access; note: string }[] {
  return workflows.flatMap((workflow) => {
    const change: Access = {};
    const notes: string[] = [];
    if (wanted.owner && (wanted.owner !== workflow.owner || wanted.ownerType !== workflow.ownerType)) {
      change.owner = wanted.owner;
      change.ownerType = wanted.ownerType;
      notes.push(`owner ${workflow.owner ?? "unknown"} → ${wanted.ownerType === "GROUP" ? "group" : "user"} ${wanted.owner}`);
    }
    if (wanted.isPrivate !== undefined && wanted.isPrivate !== workflow.isPrivate) {
      change.isPrivate = wanted.isPrivate;
      notes.push(wanted.isPrivate ? "public → private" : "private → public");
    }
    return notes.length ? [{ workflow, change, note: notes.join(", ") }] : [];
  });
}

export function exportWorkflow(http: Http, id: string, signal?: AbortSignal): Promise<WorkflowExport> {
  return http.get<WorkflowExport>(`${ROOT}/workflows/${encodeURIComponent(id)}/export`, undefined, signal);
}

export function createWorkflow(http: Http, body: WorkflowExport): Promise<Workflow> {
  return http.post<Workflow>(`${ROOT}/workflows`, body);
}

/** Moves the workflow to the trash, where Dynatrace can restore it. Never the permanent delete. */
export function trashWorkflow(http: Http, id: string): Promise<void> {
  return http.delete(`${ROOT}/workflows/${encodeURIComponent(id)}`, { trash: true });
}

export function cancelExecution(http: Http, id: string): Promise<unknown> {
  return http.post(`${ROOT}/executions/${encodeURIComponent(id)}/cancel`);
}

/**
 * An exported workflow made ready for another environment (or a second copy): the id, the actor
 * and the owner belong to the source, so Dynatrace assigns new ones (the token's user), and the
 * copy arrives deactivated so a schedule or event trigger does not fire before someone checks it.
 */
export function portable(exported: WorkflowExport): WorkflowExport {
  const { id: _id, actor: _actor, owner: _owner, ownerType: _ownerType, ...rest } = exported;
  return { ...rest, isDeployed: false };
}

/** Exported workflows read from a file: one object or a list, each with a title. */
export function parseWorkflowFile(text: string): WorkflowExport[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("The file is not JSON.");
  }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  if (!list.length) throw new Error("The file holds no workflows.");
  return list.map((w, i) => {
    if (!w || typeof w !== "object" || Array.isArray(w) || typeof (w as { title?: unknown }).title !== "string" || !(w as { title: string }).title.trim()) {
      throw new Error(`Entry ${i + 1} is not an exported workflow (it has no title).`);
    }
    return w as WorkflowExport;
  });
}

/** Splits workflows into those to create and those skipped because the title already exists. */
export function splitByTitle<T extends { title: string }>(items: T[], existingTitles: Iterable<string>, skipExisting: boolean): { create: T[]; skipped: T[] } {
  if (!skipExisting) return { create: items, skipped: [] };
  const existing = new Set([...existingTitles].map((t) => t.trim().toLowerCase()));
  const create: T[] = [];
  const skipped: T[] = [];
  for (const item of items) (existing.has(item.title.trim().toLowerCase()) ? skipped : create).push(item);
  return { create, skipped };
}

export const STATE_KIND: Record<ExecutionState, "ok" | "bad" | "warn" | undefined> = {
  SUCCESS: "ok",
  ERROR: "bad",
  CANCELLED: "warn",
  PAUSED: "warn",
  RUNNING: undefined,
  UNKNOWN: "warn",
};

const UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** The start of a relative range such as "now-24h" (m, h or d), in ms; throws on anything else. */
export function sinceOf(range: string, now = Date.now()): number {
  const m = /^now-(\d+)([mhd])$/.exec(range.trim());
  if (!m) throw new Error(`Unsupported time range "${range}".`);
  return now - Number(m[1]) * UNIT_MS[m[2]!]!;
}
