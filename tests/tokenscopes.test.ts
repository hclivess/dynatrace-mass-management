import { expect, it } from "vitest";
import { planScopes } from "../src/api/tokenscopes";
import type { ApiToken } from "../src/api/types";

const token = (name: string, scopes?: string[]) => ({ id: name, name, enabled: true, scopes }) as ApiToken;

it("keeps the existing scopes when adding, and skips tokens that have them", () => {
  const plan = planScopes([token("a", ["x"]), token("b", ["x", "y"])], "add", ["y"]);
  expect(plan.map((p) => p.next)).toEqual([["x", "y"], null]);
  expect(plan[0]!.note).toBe("+ y");
});
it("removes only the named scopes and never the last one", () => {
  const plan = planScopes([token("a", ["x", "y"]), token("b", ["y"]), token("c", ["z"])], "remove", ["y"]);
  expect(plan.map((p) => p.next)).toEqual([["x"], null, null]);
  expect(plan[1]!.note).toMatch(/without any scope/);
});
it("writes nothing when the current scopes are unknown", () => {
  expect(planScopes([token("a")], "add", ["y"])[0]!.next).toBeNull();
});
