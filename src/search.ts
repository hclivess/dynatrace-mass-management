/**
 * Search across everything DMM can do: its pages, the Settings 2.0 types it has shortcuts for,
 * the ready-made DQL queries and the person's own saved ones, and the actions inside pages ("switch monitoring mode" lives on
 * Hosts). Each entry opens the page where the thing is done.
 *
 * Matching: every word of the query must appear somewhere in the entry (title, where, or
 * keywords), ignoring case. Entries whose title starts with or contains the words rank first.
 */

import { DQL_PRESETS } from "./api/dqlpresets";
import { loadMyQueries } from "./api/myqueries";
import { SCHEMA_PRESETS } from "./api/schemas";
import { PAGES } from "./pages";

export interface SearchEntry {
  title: string;
  /** Where it is, shown under the title: "Hosts · select hosts, then the bulk bar". */
  where: string;
  /** The page and its parameters, for navigate(). */
  path: string;
  params?: Record<string, string>;
  /** Extra words people may type. */
  keywords?: string;
}

/** Actions inside pages, by the words people use for them. */
const ACTIONS: SearchEntry[] = [
  { title: "Change how often synthetic monitors run", where: "Synthetic monitors · filter by tag, select, then Frequency…", path: "/synthetic", keywords: "frequency interval minutes every http browser monitor bulk schedule" },
  { title: "Edit one field on many settings objects (alerting profiles, metric events, …)", where: "Settings 2.0 · select objects, then Edit field…", path: "/settings", params: { schema: "builtin:alerting.profile" }, keywords: "bulk edit change update alerting profile delay severity rename replace text find metric events field value" },
  { title: "Enable process group availability alerting in bulk", where: "Entities & tags · query type(PROCESS_GROUP), select groups, then Availability alerting…", path: "/entities", keywords: "process group availability monitoring alert unavailable instances pgi bulk enable" },
  { title: "Export problems of the last 60 or 90 days for Excel", where: "Problems · pick the range and status, then Export", path: "/problems", keywords: "excel csv report history months download problem list" },
  { title: "Switch monitoring mode (full-stack, infrastructure, discovery)", where: "Hosts · select hosts, then Set mode…", path: "/hosts", keywords: "infra only fullstack host units change mode" },
  { title: "Enable or disable monitoring on hosts", where: "Hosts · select hosts, then Enable monitoring or Disable monitoring", path: "/hosts", keywords: "turn off on oneagent stop start" },
  { title: "Select hosts from a pasted list or CSV", where: "Hosts · Select from list…", path: "/hosts", params: { paste: "1" }, keywords: "paste csv spreadsheet excel bulk import list ip fqdn" },
  { title: "Add or remove tags on entities", where: "Entities & tags · select entities, then Add tag… or Remove tag…", path: "/entities", keywords: "tagging label manual tags" },
  { title: "Close problems", where: "Problems · select problems, then Close", path: "/problems", keywords: "resolve acknowledge" },
  { title: "Mute vulnerabilities", where: "Vulnerabilities · select, then Mute…", path: "/vulnerabilities", keywords: "security problems cve ignore" },
  { title: "See which maintenance windows are active, upcoming or expired", where: "Maintenance windows · the Show filter", path: "/maintenance", keywords: "maintenance window state running expired list hosts in maintenance" },
  { title: "List entities in maintenance, now or upcoming", where: "Maintenance windows · Entities in maintenance…", path: "/maintenance", keywords: "which hosts are in maintenance mode lookup check host covered csv" },
  { title: "Delete expired maintenance windows", where: "Maintenance windows · Delete N expired…", path: "/maintenance", keywords: "cleanup clean up remove old maintenance windows" },
  { title: "End or extend a maintenance window", where: "Maintenance windows · select windows, then End now or Extend…", path: "/maintenance", keywords: "stop finish prolong longer maintenance" },
  { title: "Put hosts into maintenance", where: "Hosts · select hosts, then Maintenance window…, or Maintenance windows · New window…", path: "/hosts", keywords: "maintenance window create patching suppress alerts selector" },
  { title: "Add or remove tags on synthetic monitors", where: "Synthetic monitors · select, then Tags…", path: "/synthetic", keywords: "bulk tag label monitor" },
  { title: "Add a location to many synthetic monitors", where: "Synthetic monitors · select, then Locations…", path: "/synthetic", keywords: "private location new location remove location bulk monitor geolocation" },
  { title: "Turn outage alerting on or off for synthetic monitors", where: "Synthetic monitors · select, then Outage alerting…", path: "/synthetic", keywords: "alert problem notification global local outage monitor bulk" },
  { title: "Export, import or copy synthetic monitors", where: "Synthetic monitors · Import JSON…, or select, then Export or Copy to environments…", path: "/synthetic", keywords: "clickpath script backup migrate transfer tenant clone monitor" },
  { title: "Change the owner of dashboards", where: "Dashboards · select dashboards, then Change owner…", path: "/dashboards", keywords: "ownership transfer left company owner dashboard" },
  { title: "Copy dashboards to other environments", where: "Dashboards · select dashboards, then Copy to environments…", path: "/dashboards", keywords: "clone migrate uat prod tenant dashboard" },
  { title: "Import dashboards and update the existing ones", where: "Dashboards · Import JSON…", path: "/dashboards", keywords: "overwrite replace restore backup dashboard" },
  { title: "Enable or disable synthetic monitors", where: "Synthetic monitors · select, then Enable or Disable", path: "/synthetic", keywords: "browser http monitor pause" },
  { title: "Create an API token", where: "API tokens · New token…", path: "/tokens", keywords: "access token scopes" },
  { title: "Enable, disable or delete API tokens", where: "API tokens · select tokens", path: "/tokens", keywords: "revoke access token" },
  { title: "Add or remove scopes on API tokens", where: "API tokens · select tokens, then Change scopes…", path: "/tokens", keywords: "edit scope permission existing access token" },
  { title: "Copy settings to other environments", where: "Settings 2.0 · select objects, then Copy to environments…", path: "/settings", keywords: "migrate clone sync tenant" },
  { title: "Copy settings to hosts, host groups, Kubernetes clusters or process groups", where: "Settings 2.0 · select objects, then Copy to scope…", path: "/settings", keywords: "scope host group kubernetes cluster namespace process group oneagent features clone" },
  { title: "Back up all settings of an environment, or restore them", where: "Settings 2.0 · Back up all settings, or Restore backup…", path: "/settings", keywords: "backup restore export everything configuration snapshot disaster compare drift" },
  { title: "Import or export settings as JSON", where: "Settings 2.0 · Import JSON…, or select objects, then Export", path: "/settings", keywords: "backup restore file" },
  { title: "Show a field of settings objects as a column, to sort, filter or export by it", where: "Settings 2.0 · Add a column…", path: "/settings", keywords: "inventory list value consumer table csv" },
  { title: "List all AWS connections, whatever their consumer", where: "Settings 2.0 · builtin:hyperscaler-authentication.connections.aws", path: "/settings", params: { schema: "builtin:hyperscaler-authentication.connections.aws" }, keywords: "hyperscaler cloud connection inventory amazon" },
  { title: "List all Azure connections, whatever their consumer", where: "Settings 2.0 · builtin:hyperscaler-authentication.connections.azure", path: "/settings", params: { schema: "builtin:hyperscaler-authentication.connections.azure" }, keywords: "hyperscaler cloud connection inventory microsoft" },
  { title: "Delete settings objects", where: "Settings 2.0 · select objects, then Delete", path: "/settings", keywords: "remove" },
  { title: "Compare extension versions across environments", where: "Extension versions", path: "/extension-versions", keywords: "overview tenant outdated active newest" },
  { title: "Upgrade extension configurations to another version", where: "Extension configurations · select, then Change version…", path: "/extension-configs", keywords: "bulk migrate update monitoring configuration feature sets" },
  { title: "Change the ActiveGate group of extension configurations", where: "Extension configurations · select, then ActiveGate group…", path: "/extension-configs", keywords: "bulk move monitoring configuration scope" },
  { title: "Upload or download extensions", where: "Extensions · Upload zip… or Download", path: "/extensions", keywords: "zip extension 2.0 install" },
  { title: "See the minimum Dynatrace and EEC version an extension needs", where: "Extensions · click an extension", path: "/extensions", keywords: "requirements minDynatraceVersion minEECVersion oneagent custom" },
  { title: "Remove an extension version", where: "Extensions · Remove", path: "/extensions", keywords: "delete uninstall" },
  { title: "Send an event (deployment, annotation, maintenance)", where: "Events · Send event…", path: "/events", keywords: "ingest custom deployment annotation" },
  { title: "Create or delete SLOs", where: "SLOs · New SLO… or Delete", path: "/slos", keywords: "service level objective" },
  { title: "Create, edit or delete network zones", where: "Network zones · New zone…, or a row", path: "/network-zones", keywords: "zone activegate routing" },
  { title: "Import, export or delete classic dashboards", where: "Dashboards", path: "/dashboards", keywords: "backup json" },
  { title: "Export or delete request naming rules", where: "Request naming", path: "/request-naming", keywords: "naming rules import" },
  { title: "Call any API endpoint, copy as curl", where: "API explorer", path: "/api", keywords: "rest request curl platform endpoint" },
  { title: "Run a DQL query, save your own queries", where: "DQL queries · Run, Save as my query…, Import…, Export my queries", path: "/dql", keywords: "grail notebook execute query fetch logs spans" },
  { title: "Run, activate or deactivate workflows", where: "Workflows · select workflows, then Run now, Activate or Deactivate", path: "/workflows", keywords: "automation automationengine workflow trigger schedule deploy" },
  { title: "Export, import or copy workflows to other environments", where: "Workflows · Export, Import JSON…, Copy to environments…", path: "/workflows", keywords: "automation workflow backup json migrate" },
  { title: "Change the owner or visibility of workflows", where: "Workflows · select workflows, then Owner and visibility…", path: "/workflows", keywords: "automation workflow transfer ownership group team public private share admin mode" },
  { title: "Move workflows to the trash", where: "Workflows · Move to trash", path: "/workflows", keywords: "automation workflow delete remove" },
  { title: "Workflow executions, cancel a running one", where: "Workflows · Executions", path: "/workflows", keywords: "automation execution run history failed cancel" },
  { title: "Chart a metric", where: "Metric explorer", path: "/metrics", keywords: "metric selector graph timeseries" },
  { title: "Search logs", where: "Log search", path: "/logs", keywords: "log query" },
  { title: "Add, test or export environments", where: "Environments", path: "/environments", keywords: "tenant token connect encrypted backup passphrase" },
];

/** Every searchable entry. */
export function searchEntries(): SearchEntry[] {
  return [
    ...PAGES.map((p) => ({ title: p.label, where: `Page · ${p.group}`, path: p.path })),
    ...ACTIONS,
    ...SCHEMA_PRESETS.map((s) => ({ title: s.label, where: `Settings 2.0 · ${s.schemaId}`, path: "/settings", params: { schema: s.schemaId }, keywords: s.replaces })),
    ...DQL_PRESETS.map((q) => ({ title: q.title, where: `DQL query · ${q.group}`, path: "/dql", params: { preset: q.id }, keywords: q.hint })),
    ...loadMyQueries().map((q) => ({ title: q.name, where: "DQL query · My queries", path: "/dql", params: { preset: `mine:${q.name}` }, keywords: q.query })),
  ];
}

/** The entries matching the query, best first; at most `limit`. */
export function search(query: string, entries: SearchEntry[], limit = 12): SearchEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored: { entry: SearchEntry; score: number }[] = [];
  for (const entry of entries) {
    const title = entry.title.toLowerCase();
    const all = `${title} ${entry.where.toLowerCase()} ${(entry.keywords ?? "").toLowerCase()}`;
    if (!words.every((w) => all.includes(w))) continue;
    let score = 0;
    for (const w of words) {
      if (title.startsWith(w)) score += 4;
      else if (new RegExp(`\\b${escape(w)}`).test(title)) score += 3;
      else if (title.includes(w)) score += 2;
      else score += 1;
    }
    scored.push({ entry, score });
  }
  // Stable: equal scores keep the index order (pages, then actions, then settings, then queries).
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.entry);
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
