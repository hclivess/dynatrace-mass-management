/** What a copy to another environment does with each object, matched by name. */
export type CopyStep<T> = { item: T; name: string; action: "create" } | { item: T; name: string; action: "replace"; targetId: string } | { item: T; name: string; action: "skip" };

export function planCopy<T>(items: T[], name: (item: T) => string, existing: { id: string; name: string }[], overwrite: boolean): CopyStep<T>[] {
  const byName = new Map<string, string>();
  for (const e of existing) if (!byName.has(e.name)) byName.set(e.name, e.id);
  return items.map((item) => {
    const n = name(item);
    const targetId = byName.get(n);
    if (targetId === undefined) return { item, name: n, action: "create" };
    return overwrite ? { item, name: n, action: "replace", targetId } : { item, name: n, action: "skip" };
  });
}
