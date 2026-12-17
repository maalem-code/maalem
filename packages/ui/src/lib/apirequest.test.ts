import { describe, expect, it } from "vitest";
import { baseFor, buildUrl, headersFor, prettyBody, withoutSecrets } from "./apirequest";

const op = {
  path: "/pets/{id}/photos",
  params: [
    { name: "id", in: "path" as const, required: true, type: "string" },
    { name: "size", in: "query" as const, required: false, type: "integer" },
    { name: "tag", in: "query" as const, required: false, type: "string" },
    { name: "X-Trace", in: "header" as const, required: false, type: "string" },
  ],
};

describe("buildUrl", () => {
  it("substitutes and encodes path parameters, keeps only filled query parameters", () => {
    expect(buildUrl("http://localhost:8080/v1/", op, { "path:id": "a b/c", "query:size": "10", "query:tag": "" })).toEqual({
      url: "http://localhost:8080/v1/pets/a%20b%2Fc/photos?size=10",
      missing: [],
    });
  });
  it("reports missing path parameters and leaves the placeholder", () => {
    expect(buildUrl("http://x", op, {})).toEqual({ url: "http://x/pets/{id}/photos", missing: ["id"] });
  });
  it("encodes query values", () => expect(buildUrl("http://x", op, { "path:id": "1", "query:tag": "a&b=c" }).url).toBe("http://x/pets/1/photos?tag=a%26b%3Dc"));
});

describe("baseFor", () => {
  it("absolute, relative and empty servers", () => {
    expect(baseFor("http://localhost:9/api/", "http://127.0.0.1:3000")).toBe("http://localhost:9/api");
    expect(baseFor("/v1", "http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000/v1");
    expect(baseFor(undefined, "http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
  });
});

describe("headers and bodies", () => {
  it("adds declared headers and the body content type unless overridden", () => {
    const h = headersFor({ ...op, body: { contentType: "application/json", example: "{}" } }, { "header:X-Trace": "t1" }, [{ name: "Authorization", value: "Bearer x" }]);
    expect(h).toEqual([{ name: "X-Trace", value: "t1" }, { name: "Content-Type", value: "application/json" }, { name: "Authorization", value: "Bearer x" }]);
    expect(headersFor({ ...op, body: { contentType: "application/json", example: "" } }, {}, [{ name: "content-type", value: "text/plain" }])).toEqual([{ name: "content-type", value: "text/plain" }]);
  });
  it("pretty-prints JSON, leaves the rest", () => {
    expect(prettyBody([{ name: "Content-Type", value: "application/json" }], '{"a":1}')).toEqual({ text: '{\n  "a": 1\n}', json: true });
    expect(prettyBody([], "hello")).toEqual({ text: "hello", json: false });
    expect(prettyBody([], "{broken").json).toBe(false);
  });
  it("credentials are blanked before being stored", () => {
    expect(withoutSecrets([{ name: "Authorization", value: "Bearer s" }, { name: "Accept", value: "x" }, { name: "X-API-Key", value: "k" }])).toEqual([
      { name: "Authorization", value: "" }, { name: "Accept", value: "x" }, { name: "X-API-Key", value: "" },
    ]);
  });
});
