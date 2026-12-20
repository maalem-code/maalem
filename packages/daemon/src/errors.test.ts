import { describe, expect, test } from "bun:test";
import { errorCode, forbidden, limit, notFound, conflict, invalid } from "@maalem/protocol";
import { workspaceHandlers } from "./handlers/workspace.js";
import type { Call } from "./handlers/index.js";

describe("error codes", () => {
  test("each helper carries its code and message; plain errors have none", () => {
    expect([forbidden("a"), notFound("b"), conflict("c"), limit("d"), invalid("e")].map((e) => [errorCode(e), e.message])).toEqual([["forbidden", "a"], ["not_found", "b"], ["conflict", "c"], ["limit", "d"], ["invalid", "e"]]);
    expect(errorCode(new Error("x"))).toBeUndefined();
    expect(errorCode("text")).toBeUndefined();
  });
  test("a member refused by a handler gets `forbidden`", async () => {
    const call = { me: { id: "u", role: "member" }, app: {} } as unknown as Call;
    const err = await Promise.resolve()
      .then(() => workspaceHandlers.repo_add({ t: "repo_add", path: "/x" }, call))
      .then(() => undefined, (e: unknown) => e);
    expect(errorCode(err)).toBe("forbidden");
  });
});
