import { describe, expect, test } from "bun:test";
import { applyRecipe, recipeAsksInput } from "./recipes.js";

describe("recipes", () => {
  test("the input goes where the placeholder is, in the prompt and the task title", () => {
    const r = { prompt: "Add an endpoint: {{input}}. Write tests.", taskTitle: "Endpoint {{input}}" };
    expect(recipeAsksInput(r)).toBe(true);
    expect(applyRecipe(r, "  GET /health ")).toEqual({ prompt: "Add an endpoint: GET /health. Write tests.", taskTitle: "Endpoint GET /health" });
  });
  test("a recipe without a placeholder asks for nothing, and input given anyway is appended, not lost", () => {
    const r = { prompt: "Review the open TODOs." };
    expect(recipeAsksInput(r)).toBe(false);
    expect(applyRecipe(r)).toEqual({ prompt: "Review the open TODOs." });
    expect(applyRecipe(r, "only in src/")).toEqual({ prompt: "Review the open TODOs.\n\nonly in src/" });
    expect(applyRecipe({}, "just this")).toEqual({ prompt: "just this" });
  });
  test("every occurrence is replaced, and a recipe can have no prompt at all", () => {
    expect(applyRecipe({ prompt: "{{input}} / {{input}}" }, "x").prompt).toBe("x / x");
    expect(applyRecipe({ taskTitle: "Plain task" })).toEqual({ taskTitle: "Plain task" });
  });
});
