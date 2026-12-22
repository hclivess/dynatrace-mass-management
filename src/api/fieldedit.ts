/**
 * Edits one field across many Settings 2.0 objects: list the fields the objects share, read and
 * set a value by dotted path, and parse what the user typed into the field's own type.
 */

/** Dotted path; a segment ending in "[]" means every entry of that list. */
export type Path = string;

/** Dotted paths of every scalar (or scalar array) field found in any of the values, sorted. */
export function fieldPaths(values: unknown[]): Path[] {
  const found = new Set<Path>();
  const walk = (node: unknown, prefix: string) => {
    if (node === null || typeof node !== "object") {
      if (prefix) found.add(prefix);
      return;
    }
    if (Array.isArray(node)) {
      // A list of scalars is one field; in a list of objects (rules, filters) each field is
      // offered as "list[].field" and changes that field in every entry.
      if (node.every((v) => v === null || typeof v !== "object")) {
        if (prefix) found.add(prefix);
      } else {
        node.forEach((v) => walk(v, `${prefix}[]`));
      }
      return;
    }
    for (const [key, child] of Object.entries(node)) walk(child, prefix ? `${prefix}.${key}` : key);
  };
  values.forEach((v) => walk(v, ""));
  return [...found].sort();
}

/** Every value at `path`: one for plain paths, one per list entry for paths with "[]". */
export function getAll(value: unknown, path: Path): unknown[] {
  let nodes: unknown[] = [value];
  for (const segment of path.split(".")) {
    const each = segment.endsWith("[]");
    const key = each ? segment.slice(0, -2) : segment;
    nodes = nodes.flatMap((node) => {
      if (node === null || typeof node !== "object") return each ? [] : [undefined];
      const child = (node as Record<string, unknown>)[key];
      return each ? (Array.isArray(child) ? child : []) : [child];
    });
  }
  return nodes;
}

/** The value at `path` for display: the value itself, or the list of values for "[]" paths. */
export function getPath(value: unknown, path: Path): unknown {
  const all = getAll(value, path);
  return path.includes("[]") ? all : all[0];
}

/** The value at `path` for a table cell, which sorts and filters on it; lists read "a, b". */
export function cellValue(value: unknown, path: Path): string | number | boolean | undefined {
  const text = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : String(v));
  const all = getAll(value, path).flat().filter((v) => v !== undefined && v !== null);
  const [only] = all;
  if (all.length === 1 && (typeof only === "number" || typeof only === "boolean")) return only;
  return all.length ? all.map(text).join(", ") : undefined;
}

/** A copy of `value` with `update` applied at `path`; missing parent objects are created, missing lists are left alone. */
export function updatePath<T>(value: T, path: Path, update: (current: unknown) => unknown): T {
  const segments = path.split(".");
  const apply = (node: unknown, i: number): unknown => {
    if (i === segments.length) return update(node);
    const segment = segments[i]!;
    const each = segment.endsWith("[]");
    const key = each ? segment.slice(0, -2) : segment;
    const base = node !== null && typeof node === "object" && !Array.isArray(node) ? (node as Record<string, unknown>) : {};
    if (each) {
      const list = base[key];
      if (!Array.isArray(list)) return node;
      return { ...base, [key]: list.map((entry) => apply(entry, i + 1)) };
    }
    return { ...base, [key]: apply(base[key], i + 1) };
  };
  return apply(value, 0) as T;
}

export function setPath<T>(value: T, path: Path, next: unknown): T {
  return updatePath(value, path, () => next);
}

export type FieldKind = "boolean" | "number" | "string" | "json";

/** The kind of a field, judged from the values the objects hold now. */
export function fieldKind(samples: unknown[]): FieldKind {
  const present = samples.filter((s) => s !== undefined && s !== null);
  if (!present.length) return "string";
  if (present.every((s) => typeof s === "boolean")) return "boolean";
  if (present.every((s) => typeof s === "number")) return "number";
  if (present.every((s) => typeof s === "string")) return "string";
  return "json";
}

/** Turns the typed text into a value of `kind`; throws a readable error when it does not fit. */
export function parseField(text: string, kind: FieldKind): unknown {
  switch (kind) {
    case "boolean":
      if (text === "true" || text === "false") return text === "true";
      throw new Error("Choose true or false.");
    case "number": {
      const n = Number(text.trim());
      if (!text.trim() || !Number.isFinite(n)) throw new Error(`“${text}” is not a number.`);
      return n;
    }
    case "string":
      return text;
    case "json":
      try {
        return JSON.parse(text);
      } catch {
        throw new Error("Not valid JSON.");
      }
  }
}

/** Short display of a field value for previews. */
export function show(value: unknown): string {
  if (value === undefined) return "(not set)";
  const text = typeof value === "string" ? `“${value}”` : JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

/** Replaces every occurrence of `find` in a string field; non-strings are left alone. */
export function replaceText(current: unknown, find: string, replacement: string): unknown {
  return typeof current === "string" && find ? current.split(find).join(replacement) : current;
}
