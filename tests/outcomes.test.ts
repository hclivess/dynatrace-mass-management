import { describe, expect, it } from "vitest";
import { ApiError } from "../src/api/http";
import { attempt, describeResponse, settingsOutcomes, settingsResults } from "../src/api/outcomes";

describe("attempt", () => {
  it("records each answer, and the API's message and body for each failure", async () => {
    const outcomes = await attempt(["a", "b"], (x) => x, async (x) => {
      if (x === "b") throw new ApiError("Not found (404, DELETE /x).", 404, { error: { message: "gone" } });
      return { id: "ID-1" };
    });
    expect(outcomes).toEqual([
      { name: "a", ok: true, detail: "done: id ID-1", response: { id: "ID-1" } },
      { name: "b", ok: false, detail: "Not found (404, DELETE /x).", response: { status: 404, body: { error: { message: "gone" } } } },
    ]);
  });

  it("keeps going after a plain error", async () => {
    const outcomes = await attempt([1, 2], String, async (x) => {
      if (x === 1) throw new Error("network down");
    });
    expect(outcomes.map((o) => [o.ok, o.detail])).toEqual([[false, "network down"], [true, "done (no content)"]]);
  });
});

describe("settingsOutcomes", () => {
  it("pairs the API's per-object answers with the names, with constraint violations", () => {
    const outcomes = settingsOutcomes(["web01", "web02", "web03"], [
      { code: 200, objectId: "obj-1" },
      { code: 400, error: { code: 400, message: "Invalid", constraintViolations: [{ path: "monitoringMode", message: "unknown value" }] } },
    ], "switched");
    expect(outcomes.map((o) => [o.name, o.ok, o.detail])).toEqual([
      ["web01", true, "switched (200, obj-1)"],
      ["web02", false, "400 · Invalid · monitoringMode: unknown value"],
      ["web03", false, "The API sent no answer for this object."],
    ]);
  });
});

describe("settingsResults", () => {
  it("reads the per-object list from an error whose body is that list", async () => {
    const body = [{ code: 400, error: { code: 400, message: "bad" } }];
    expect(await settingsResults(() => Promise.reject(new ApiError("failed", 400, body)))).toEqual(body);
  });

  it("rethrows any other error", async () => {
    await expect(settingsResults(() => Promise.reject(new ApiError("denied", 403, { error: { message: "x" } })))).rejects.toThrow("denied");
  });
});

describe("describeResponse", () => {
  it("names the useful fields and says when there was no body", () => {
    expect(describeResponse(undefined)).toBe("done (no content)");
    expect(describeResponse({ matchedEntitiesCount: 3, other: { x: 1 } })).toBe("done: matchedEntitiesCount 3");
    expect(describeResponse({ foo: 1 })).toBe("done");
  });
});
