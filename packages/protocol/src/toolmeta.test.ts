import { describe, expect, test } from "bun:test";
import { toolMetaOf } from "./toolmeta.js";

describe("toolMetaOf", () => {
  test("nothing known, nothing returned", () => {
    expect(toolMetaOf(undefined)).toEqual({});
    expect(toolMetaOf({})).toEqual({});
    expect(toolMetaOf({ _meta: "x" })).toEqual({});
  });
  test("reads the neutral fields", () => {
    expect(toolMetaOf({ toolName: "Bash", parentToolCallId: "t1" })).toEqual({ name: "Bash", parentId: "t1" });
  });
  test("reads events stored before the neutral fields existed", () => {
    expect(toolMetaOf({ _meta: { claudeCode: { toolName: "Read", parentToolUseId: "p" } } })).toEqual({ name: "Read", parentId: "p" });
  });
  test("neutral fields win over the legacy ones", () => {
    expect(toolMetaOf({ toolName: "new", _meta: { claudeCode: { toolName: "old" } } }).name).toBe("new");
  });
  test("a null or empty parent is no parent; odd types are skipped", () => {
    expect(toolMetaOf({ parentToolCallId: null, _meta: { claudeCode: { parentToolUseId: null } } })).toEqual({});
    expect(toolMetaOf({ toolName: "", _meta: { claudeCode: { toolName: 3, parentToolUseId: {} } } })).toEqual({});
  });
});
