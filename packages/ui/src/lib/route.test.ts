import { describe, expect, test } from "vitest";
import { hostKind, routeFromStats, routeOfAddress } from "./route";

describe("hostKind", () => {
  test("this machine", () => {
    for (const h of ["localhost", "app.localhost", "127.0.0.1", "127.8.0.2", "[::1]"]) expect(hostKind(h)).toBe("local");
  });
  test("a local network", () => {
    for (const h of ["10.211.55.7", "172.16.0.1", "172.31.255.1", "192.168.1.20", "169.254.3.4", "100.64.0.9", "xenux", "xenux.local", "nas.lan", "box.home.arpa", "xenux.shared", "[fd12:3456::1]", "[fe80::1]"]) expect(hostKind(h)).toBe("lan");
  });
  test("the Internet", () => {
    for (const h of ["maalem.dev", "8.8.8.8", "172.32.0.1", "172.15.0.1", "100.128.0.1", "192.169.0.1", "[2001:db8::1]", "Example.COM."]) expect(hostKind(h)).toBe("internet");
  });
});

test("the address bar gives the route and whether it is encrypted", () => {
  expect(routeOfAddress({ hostname: "10.0.0.5", protocol: "http:" })).toEqual({ kind: "lan", via: "http", secure: false });
  expect(routeOfAddress({ hostname: "daemon.example.org", protocol: "https:" })).toEqual({ kind: "internet", via: "http", secure: true });
});

describe("routeFromStats", () => {
  const stats = (local: string, remote: string, how: "transport" | "nominated" = "transport") => [
    { type: "local-candidate", id: "l", candidateType: local },
    { type: "remote-candidate", id: "r", candidateType: remote },
    { type: "candidate-pair", id: "p", localCandidateId: "l", remoteCandidateId: "r", nominated: how === "nominated", state: "succeeded" },
    ...(how === "transport" ? [{ type: "transport", id: "t", selectedCandidatePairId: "p" }] : []),
  ];
  test("two host candidates are the same LAN", () => expect(routeFromStats(stats("host", "host"))?.kind).toBe("lan"));
  test("the candidates in use are reported, with the transport when known", () => {
    expect(routeFromStats(stats("host", "relay"))?.candidates).toEqual({ local: "host", remote: "relay" });
    const withProtocol = stats("srflx", "srflx").map((s) => (s.id === "l" ? { ...s, protocol: "udp" } : s));
    expect(routeFromStats(withProtocol)?.candidates).toEqual({ local: "srflx", remote: "srflx", protocol: "udp" });
  });
  test("a server-reflexive or peer-reflexive candidate crosses the Internet", () => {
    expect(routeFromStats(stats("host", "srflx"))?.kind).toBe("internet");
    expect(routeFromStats(stats("prflx", "host", "nominated"))?.kind).toBe("internet");
  });
  test("a TURN candidate on either side is a relay", () => {
    expect(routeFromStats(stats("relay", "srflx"))).toMatchObject({ kind: "relay", via: "turn", secure: true });
    expect(routeFromStats(stats("host", "relay"))?.kind).toBe("relay");
  });
  test("nothing chosen yet", () => expect(routeFromStats([{ type: "candidate-pair", id: "p", state: "in-progress" }])).toBeUndefined());
});
