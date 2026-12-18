import { describe, expect, test } from "vitest";
import { nextStep, stepsOf } from "./onboarding";

const none = { agentTested: false, workspace: false, repo: false, session: false };
describe("first steps", () => {
  test("the steps come in order and the next one is the first undone", () => {
    expect(stepsOf(none).map((s) => s.id)).toEqual(["agent", "workspace", "repo", "session"]);
    expect(nextStep(none)?.id).toBe("agent");
    expect(nextStep({ ...none, agentTested: true })?.id).toBe("workspace");
    expect(nextStep({ agentTested: true, workspace: true, repo: false, session: false })?.id).toBe("repo");
  });
  test("a step done later does not skip an earlier one", () => {
    expect(nextStep({ ...none, repo: true })?.id).toBe("agent");
  });
  test("nothing is left when everything is done", () => {
    expect(nextStep({ agentTested: true, workspace: true, repo: true, session: true })).toBeNull();
  });
});
