import { describe, expect, test } from "bun:test";
import { parseCookies, sign, verify } from "./crypto.js";
import { GithubOAuth } from "./github.js";
import { newCode, normaliseCode, Pairing, PAIRING_TTL_MS } from "./pairing.js";
import { MemoryStore } from "./store.js";

describe("signed values", () => {
  test("round trip, tamper, expiry, wrong secret", () => {
    const v = sign("user-1", 2000, "s3cret");
    expect(verify(v, "s3cret", 1000)).toBe("user-1");
    expect(verify(v, "s3cret", 2000)).toBeUndefined(); // expired at its expiry
    expect(verify(v, "other", 1000)).toBeUndefined();
    const [p, e, s] = v.split(".");
    expect(verify(`${Buffer.from("admin-1").toString("base64url")}.${e}.${s}`, "s3cret", 1000)).toBeUndefined(); // another payload, same signature
    expect(verify(`${p}.9999999.${s}`, "s3cret", 1000)).toBeUndefined(); // cannot extend its life
    expect(verify(undefined, "s3cret", 1)).toBeUndefined();
    expect(verify("a.b", "s3cret", 1)).toBeUndefined();
  });
  test("a payload may contain dots", () => {
    expect(verify(sign("a.b.c", 9e9, "k"), "k", 1)).toBe("a.b.c");
  });
  test("cookie header parsing", () => {
    expect(parseCookies("a=1; b=x%20y; bad; c=")).toEqual({ a: "1", b: "x y", c: "" });
    expect(parseCookies(null)).toEqual({});
  });
});

describe("pairing codes", () => {
  test("look like ABCD-EFGH without confusable characters", () => {
    for (let i = 0; i < 50; i++) expect(newCode()).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  });
  test("what a person types is brought to the stored form", () => {
    expect(normaliseCode("abcd efgh")).toBe("ABCD-EFGH");
    expect(normaliseCode(" abcd-efgh ")).toBe("ABCD-EFGH");
    expect(normaliseCode("short")).toBe("SHORT");
  });
});

describe("Pairing", () => {
  const make = () => {
    let t = 1000;
    const store = new MemoryStore();
    return { store, pairing: new Pairing(store, "https://relay.test", () => t), advance: (ms: number) => void (t += ms) };
  };
  test("start → pending → approved by a person → the daemon collects its token once", async () => {
    const { store, pairing } = make();
    const s = await pairing.start("laptop");
    expect(s.verifyUrl).toBe(`https://relay.test/pair?code=${s.code}`);
    expect(await pairing.poll(s.code, s.deviceSecret)).toEqual({ status: "pending" });
    expect(await pairing.describe(s.code)).toEqual({ daemonName: "laptop" });
    expect(await pairing.approve(s.code.toLowerCase(), "u1")).toBe(true);
    const done = await pairing.poll(s.code, s.deviceSecret);
    expect(done.status).toBe("approved");
    if (done.status !== "approved") throw new Error("unreachable");
    expect(done.daemonToken).toMatch(/^mld_/);
    const d = await store.daemon(done.daemonId);
    expect(d).toMatchObject({ ownerId: "u1", name: "laptop" });
    expect(d?.tokenHash).not.toContain(done.daemonToken); // only a hash is stored
    expect(await pairing.poll(s.code, s.deviceSecret)).toEqual({ status: "expired" }); // collected once
    expect(await store.daemonsOf("u1")).toHaveLength(1);
  });
  test("a wrong secret learns nothing: same answer as an unknown code, and the pairing survives", async () => {
    const { pairing } = make();
    const s = await pairing.start("laptop");
    expect(await pairing.poll(s.code, "wrong-secret-0000000")).toEqual({ status: "expired" });
    expect(await pairing.poll("ZZZZ-ZZZZ", s.deviceSecret)).toEqual({ status: "expired" });
    expect(await pairing.poll(s.code, s.deviceSecret)).toEqual({ status: "pending" });
  });
  test("a code expires, for the daemon and for the approval", async () => {
    const { pairing, advance } = make();
    const s = await pairing.start("laptop");
    advance(PAIRING_TTL_MS + 1);
    expect(await pairing.poll(s.code, s.deviceSecret)).toEqual({ status: "expired" });
    expect(await pairing.approve(s.code, "u1")).toBe(false);
    expect(await pairing.describe(s.code)).toBeUndefined();
  });
  test("only the first approval counts", async () => {
    const { pairing } = make();
    const s = await pairing.start("laptop");
    expect(await pairing.approve(s.code, "u1")).toBe(true);
    expect(await pairing.approve(s.code, "u2")).toBe(false);
  });
});

describe("GithubOAuth", () => {
  const fake = (routes: Record<string, (init?: RequestInit) => Response>) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      const h = routes[String(url)];
      if (!h) return new Response("nope", { status: 404 });
      return h(init);
    }) as unknown as typeof fetch;
  const cfg = (f: typeof fetch) => new GithubOAuth({ clientId: "cid", clientSecret: "sec", authorizeUrl: "https://gh.test/authorize", tokenUrl: "https://gh.test/token", apiUrl: "https://api.gh.test", fetch: f });

  test("the authorize URL asks for identity only, with the state and redirect", () => {
    const u = new URL(cfg(fake({})).authorizeUrl("st4te", "https://relay.test/auth/github/callback"));
    expect(u.origin + u.pathname).toBe("https://gh.test/authorize");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ client_id: "cid", state: "st4te", scope: "read:user", redirect_uri: "https://relay.test/auth/github/callback" });
  });
  test("a code becomes a profile", async () => {
    let tokenBody: unknown;
    const g = cfg(fake({
      "https://gh.test/token": (init) => { tokenBody = JSON.parse(String(init?.body)); return Response.json({ access_token: "gho_x" }); },
      "https://api.gh.test/user": (init) => (new Headers(init?.headers).get("authorization") === "Bearer gho_x" ? Response.json({ id: 7, login: "ana", name: "Ana", avatar_url: "http://a" }) : new Response("", { status: 401 })),
    }));
    expect(await g.profileFor("thecode", "https://relay.test/cb")).toEqual({ id: 7, login: "ana", name: "Ana", avatarUrl: "http://a" });
    expect(tokenBody).toEqual({ client_id: "cid", client_secret: "sec", code: "thecode", redirect_uri: "https://relay.test/cb" });
  });
  test("a refused code, an HTTP failure and a strange profile are errors", async () => {
    await expect(cfg(fake({ "https://gh.test/token": () => Response.json({ error: "bad_verification_code", error_description: "The code passed is incorrect" }) })).profileFor("x", "r")).rejects.toThrow("incorrect");
    await expect(cfg(fake({ "https://gh.test/token": () => new Response("", { status: 500 }) })).profileFor("x", "r")).rejects.toThrow("500");
    await expect(cfg(fake({ "https://gh.test/token": () => Response.json({ access_token: "t" }), "https://api.gh.test/user": () => Response.json({ login: "no-id" }) })).profileFor("x", "r")).rejects.toThrow("unexpected");
  });
});
