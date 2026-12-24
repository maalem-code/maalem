import { expect, test } from "vitest";
import { createJar, onTarget } from "./webproxy";

const target = "http://127.0.0.1:3000";
test("the frame only ever reaches the previewed server", () => {
  expect(onTarget("/a?b=1", target)).toBe(`${target}/a?b=1`);
  expect(onTarget("http://localhost:3000/a", target)).toBe(`${target}/a`);
  expect(onTarget("ws://preview.example/hmr", target)).toBe(`${target}/hmr`);
  expect(onTarget("http://127.0.0.1:4317/api/me", target)).toBeUndefined();
  expect(onTarget("http://169.254.169.254/latest", target)).toBe(`${target}/latest`);
  expect(onTarget("file:///etc/passwd", target)).toBeUndefined();
});
test("keeps cookies and forgets the expired ones", () => {
  const jar = createJar();
  jar.set("sid=abc; Path=/; HttpOnly");
  jar.set("theme=dark");
  jar.set("theme=; Max-Age=0");
  expect(jar.header()).toBe("sid=abc");
});
