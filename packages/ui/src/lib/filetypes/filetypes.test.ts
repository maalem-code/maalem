import { bundledThemes, createHighlighter } from "shiki";
import { describe, expect, it } from "vitest";
import { iconName, iconUrl } from "./icons";
import { grammarOf, languageOf } from "./languages";
import { endings, readAs } from "./own";

describe("readAs", () => {
  it("reads a template or a sample as what it holds", () => {
    expect(readAs("a/values.yaml.tmpl")).toBe("values.yaml");
    expect(readAs("Config.JSON.example")).toBe("config.json");
    expect(readAs("page.tmpl")).toBe("page.gotmpl");
    expect(readAs(".env.local")).toBe(".env");
    expect(readAs("constructor")).toBe("constructor");
  });
  it("tries the longest ending first", () => expect(endings("a.test.ts")).toEqual(["test.ts", "ts"]));
});

describe("icons", () => {
  it("knows names, compound endings and extensions", () => {
    for (const [file, icon] of [["Caddyfile", "caddy"], ["deploy/Dockerfile", "docker"], ["api/user.proto", "proto"], ["main.tf", "terraform"], ["go.mod", "go-mod"], ["a.vue", "vue"], ["LICENSE", "license"], ["values.yaml.tmpl", "yaml"]] as const) expect(iconName(file), file).toBe(icon);
    expect(iconName("a.test.ts")).not.toBe(iconName("a.ts"));
    expect(iconName("mystery.zzz")).toBe("file");
    expect(iconName("constructor")).toBe("file");
  });
  it("gives a picture for each, the plain page included", () => {
    for (const f of ["Caddyfile", "a.ts", "mystery.zzz"]) expect(decodeURIComponent(iconUrl(f)), f).toMatch(/^data:image\/svg\+xml,<svg/);
  });
});

describe("languages", () => {
  it("finds the language of a file", () => {
    const of = { "Caddyfile": "caddyfile", "relay.caddyfile": "caddyfile", "src/app.vue": "vue", "a.ts": "typescript", "a.tsx": "tsx", "a.mjs": "javascript", "a.md": "markdown", "a.rs": "rust", "a.h": "c", "a.sql": "sql", "a.json": "json", "a.yml": "yaml", "a.sh": "shellscript", "a.svg": "xml", "a.html": "html", "a.py": "python", "a.go": "go", "go.mod": "go", "a.proto": "proto", "a.tf": "terraform", "a.gradle": "groovy", ".gitignore": "ini", "bun.lock": "json", "poetry.lock": "toml", Dockerfile: "docker", "relay.Dockerfile": "docker", "Dockerfile.dev": "docker", Makefile: "make", ".env.local": "dotenv", "values.yaml.tmpl": "yaml", "app.conf": "ini" };
    expect(Object.fromEntries(Object.keys(of).map((f) => [f, languageOf(f)]))).toEqual(of);
    for (const f of ["data.unknownext", "constructor", "a.constructor", "LICENSE", "a.png"]) expect(languageOf(f), f).toBeNull();
  });
  it("finds the name written after a fence", () => {
    const of = { ts: "typescript", js: "javascript", sh: "shellscript", bash: "shellscript", console: "shellsession", yml: "yaml", "c++": "cpp", caddyfile: "caddyfile", golang: "go", py: "python", diff: "diff" };
    expect(Object.fromEntries(Object.keys(of).map((f) => [f, languageOf(f)]))).toEqual(of);
    expect(languageOf("text")).toBeNull();
  });
  it("colours a Caddyfile with the grammar kept here", async () => {
    const h = await createHighlighter({ themes: [bundledThemes["github-dark-default"]], langs: [(await grammarOf("caddyfile")!()) as never] });
    const lines = h.codeToTokensBase("example.com {\n\treverse_proxy localhost:8080 # app\n}\n", { lang: "caddyfile" as never, theme: "github-dark-default" });
    expect(new Set(lines.flat().map((t) => t.color)).size).toBeGreaterThan(2);
  }, 20_000);
});
