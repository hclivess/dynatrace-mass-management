/**
 * Turning a pasted list of hosts (from a spreadsheet, a CSV export, a ticket, a mail) into host
 * entities.
 *
 * A plain list is split on new lines, commas, semicolons and tabs. A table (CSV, or cells copied
 * from a spreadsheet: at least two rows with the same number of columns, quoted fields allowed) is
 * read by column: only the columns that name at least one known host are used, so dates, OS names
 * or groups next to the host names are ignored. When no column names a host, the column whose
 * header says host, server, name, FQDN, IP or similar is used, else every column. A first row
 * that names no host but looks like column titles is skipped as the header.
 *
 * Each entry matches, ignoring case: an entity ID (HOST-…), a display name, or an IP address.
 * When none of those match, a full name and a short name match each other (`web01.corp.example`
 * ↔ `web01`), but only when exactly one host fits; two full names in different domains never
 * match. An entry that fits several hosts is reported as ambiguous and selects none of them, so a
 * paste never changes a host nobody named. A list entry with spaces that matches nothing is tried
 * again word by word, for lists separated by spaces.
 */

export interface PastedHost {
  entityId: string;
  displayName: string;
  ipAddresses?: string[];
}

export interface HostListMatch<T extends PastedHost> {
  /** Hosts found, each once, in the order of the list. */
  found: T[];
  /** Entries that match no host. */
  notFound: string[];
  /** Entries that match more than one host, with the names of those hosts. */
  ambiguous: { entry: string; candidates: string[] }[];
  /** Set when the paste was read as a table: the columns used, and whether a header row was skipped. */
  table?: { columns: string[]; rows: number; header: boolean };
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
/** Column titles that name hosts. */
const HOST_HEADER = /host|server|computer|machine|node|device|fqdn|dns|\bip\b|ip.?address|entity|^name$/i;
/** A whole title on top of a one-column list ("Hostname"), never a host that merely contains such a word ("ghost"). */
const LIST_TITLE = /^(hosts?|host ?names?|servers?|server ?names?|computers?|computer ?names?|machines?|nodes?|devices?|fqdns?|dns ?names?|ips?|ip ?address(es)?|entit(y|ies)( ?ids?)?|names?)$/i;
/** Column titles in general, to tell a header row from a first host. */
const ANY_HEADER = /^[a-z][a-z0-9 ._()-]*$/i;

/** The entries of a pasted plain list, trimmed, without empty ones and repeats. */
export function parseHostList(text: string): string[] {
  return unique(text.split(/[\r\n,;\t]+/));
}

/** The cells of a pasted table, or null when the text is not one. */
export function parseTable(text: string): string[][] | null {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return null;
  for (const delimiter of ["\t", ";", ","]) {
    const rows = parseDelimited(lines.join("\n"), delimiter);
    const width = rows[0]?.length ?? 0;
    if (width >= 2 && rows.length >= 2 && rows.every((row) => row.length === width)) return rows;
  }
  return null;
}

/** The hosts named in a pasted list or table. */
export function matchHostList<T extends PastedHost>(text: string, hosts: T[]): HostListMatch<T> {
  const lookup = indexHosts(hosts);
  const result: HostListMatch<T> = { found: [], notFound: [], ambiguous: [] };
  const take = (entry: string): boolean => {
    const candidates = lookup(entry);
    if (!candidates) return false;
    if (candidates.length > 1) {
      if (!result.ambiguous.some((a) => a.entry.toLowerCase() === entry.toLowerCase())) result.ambiguous.push({ entry, candidates: candidates.map((h) => h.displayName) });
    } else if (!result.found.includes(candidates[0]!)) {
      result.found.push(candidates[0]!);
    }
    return true;
  };

  const table = parseTable(text);
  if (table) {
    const { entries, columns, header } = tableEntries(table, (cell) => lookup(cell) !== undefined);
    result.table = { columns, rows: table.length - (header ? 1 : 0), header };
    for (const entry of entries) if (!take(entry)) result.notFound.push(entry);
    return result;
  }

  for (const entry of parseHostList(text)) {
    if (take(entry)) continue;
    const words = entry.split(/\s+/);
    if (words.length < 2) {
      result.notFound.push(entry);
      continue;
    }
    for (const word of words) if (!take(word)) result.notFound.push(word);
  }
  // A one-column paste with a title on top ("hostname") is not a host nobody could find.
  if (result.notFound[0] && LIST_TITLE.test(result.notFound[0]) && parseHostList(text)[0] === result.notFound[0]) result.notFound.shift();
  return result;
}

/** The IP addresses of a host entity, whether the property holds a list or a single string. */
export function ipAddresses(properties: Record<string, unknown> | undefined): string[] {
  const value = properties?.ipAddress;
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  return typeof value === "string" ? [value] : [];
}

/** A lookup from one entry to the hosts it fits, or undefined when it fits none. */
function indexHosts<T extends PastedHost>(hosts: T[]): (entry: string) => T[] | undefined {
  const exact = new Map<string, T[]>();
  const short = new Map<string, T[]>();
  const add = (map: Map<string, T[]>, key: string, host: T) => {
    const list = map.get(key) ?? [];
    if (!list.includes(host)) map.set(key, [...list, host]);
  };
  for (const host of hosts) {
    add(exact, host.entityId.toLowerCase(), host);
    add(exact, host.displayName.toLowerCase(), host);
    for (const ip of host.ipAddresses ?? []) add(exact, ip.toLowerCase(), host);
    if (!IPV4.test(host.displayName)) add(short, shortName(host.displayName), host);
  }
  return (entry) => {
    const candidates = exact.get(entry.toLowerCase()) ?? (IPV4.test(entry) ? undefined : shortMatches(entry, short.get(shortName(entry))));
    return candidates?.length ? candidates : undefined;
  };
}

/** The cells of the columns that hold hosts, row by row, without the header row. */
function tableEntries(table: string[][], isHost: (cell: string) => boolean): { entries: string[]; columns: string[]; header: boolean } {
  const first = table[0]!;
  const header = !first.some((cell) => isHost(cell.trim())) && first.every((cell) => !cell.trim() || ANY_HEADER.test(cell.trim()));
  const body = header ? table.slice(1) : table;
  const indexes = first.map((_, i) => i);
  let used = indexes.filter((i) => body.some((row) => isHost(row[i]!.trim())));
  if (!used.length && header) used = indexes.filter((i) => HOST_HEADER.test(first[i]!.trim()));
  if (!used.length) used = indexes;
  return {
    entries: unique(body.flatMap((row) => used.map((i) => row[i]!))),
    columns: used.map((i) => (header && first[i]!.trim()) || `column ${i + 1}`),
    header,
  };
}

/** Rows of delimited text with RFC 4180 quoting ("a ""quoted"" cell", delimiters inside quotes). */
function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      rows.push([...row, cell]);
      row = [];
      cell = "";
    } else if (c !== "\r") cell += c;
  }
  rows.push([...row, cell]);
  return rows;
}

/** Trimmed, non-empty values, each once (ignoring case), in order. */
function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (value && !seen.has(value.toLowerCase())) {
      seen.add(value.toLowerCase());
      out.push(value);
    }
  }
  return out;
}

/** Short-name candidates, only where one side is a short name: two different domains never match. */
function shortMatches<T extends PastedHost>(entry: string, hosts: T[] | undefined): T[] | undefined {
  return entry.includes(".") ? hosts?.filter((h) => !h.displayName.includes(".")) : hosts;
}

function shortName(name: string): string {
  return name.toLowerCase().split(".")[0]!;
}
