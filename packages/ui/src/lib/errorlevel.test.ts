import { expect, test } from "vitest";
import { errorLevel } from "./errorlevel";

test("refusals and caps are warnings; unknown, invalid and uncoded errors are errors", () => {
  expect(["forbidden", "conflict", "limit"].map((c) => errorLevel(c as never))).toEqual(["warning", "warning", "warning"]);
  expect([undefined, "not_found", "invalid"].map((c) => errorLevel(c as never))).toEqual(["error", "error", "error"]);
});
