// A real coturn (Docker, throwaway container) and the real daemon-side WebRTC peer, with both ends forced to use TURN only:
// proves the credentials the service hands out are accepted by coturn and that the data channel works through the relay.
import { $ } from "bun";
import { Reassembler, RTC_CHANNEL, chunkMessage, type RtcSignal } from "../packages/protocol/src/index.js";
import { turnCredentials } from "../packages/relay/src/turn.js";
import { DaemonRtcPeer } from "../packages/daemon/src/rtc-peer.js";
import { RTCPeerConnection } from "werift";

const SECRET = "e2e-" + Math.random().toString(36).slice(2);
const NAME = "maalem-turn-e2e-" + process.pid;
const log = (m: string) => console.log(m);
let failed = 0;
const check = (ok: boolean, m: string) => { console.log(`${ok ? "PASS" : "FAIL"} ${m}`); if (!ok) failed++; };

try {
  await $`docker run -d --rm --name ${NAME} -p 3478:3478/udp -p 3478:3478/tcp -p 49160-49200:49160-49200/udp coturn/coturn -n --log-file=stdout --use-auth-secret --static-auth-secret=${SECRET} --realm=maalem.test --listening-port=3478 --min-port=49160 --max-port=49200 --external-ip=127.0.0.1 --allow-loopback-peers --no-tls`.quiet();
  await new Promise((r) => setTimeout(r, 2500));
  const turn = turnCredentials({ urls: ["turn:127.0.0.1:3478?transport=udp"], secret: SECRET, ttlSeconds: 600 }, "e2e", Date.now());
  const ice = { stun: [], turn: [turn], relayFallback: false };

  const page = new RTCPeerConnection({ iceServers: [{ urls: turn.urls, username: turn.username, credential: turn.credential }], iceTransportPolicy: "relay" });
  const got: string[] = [];
  const re = new Reassembler();
  let daemon!: DaemonRtcPeer;
  const attached: { send(data: string): void; on(event: "message", fn: (b: Buffer) => void): void }[] = [];
  const inbound: string[] = [];
  const toDaemon = (m: RtcSignal) => void daemon.signal(m);
  const dc = page.createDataChannel(RTC_CHANNEL);
  dc.onMessage.subscribe((d) => { const w = re.push(String(d)); if (w !== undefined) got.push(w); });
  page.onIceCandidate.subscribe((c) => toDaemon({ kind: "candidate", candidate: c ? { candidate: c.candidate, sdpMid: c.sdpMid ?? null, sdpMLineIndex: c.sdpMLineIndex ?? null } : null }));
  const candidates: string[] = [];
  daemon = new DaemonRtcPeer({
    ice, policy: "relay",
    signal: async (m) => {
      if (m.kind === "answer") await page.setRemoteDescription({ type: "answer", sdp: m.sdp });
      else if (m.kind === "candidate" && m.candidate) { candidates.push(m.candidate.candidate); await page.addIceCandidate({ candidate: m.candidate.candidate, sdpMid: m.candidate.sdpMid ?? undefined, sdpMLineIndex: m.candidate.sdpMLineIndex ?? undefined }); }
    },
    attach: (s) => { attached.push(s); s.on("message", (b: Buffer) => inbound.push(String(b))); },
    closed: () => {},
  });
  await page.setLocalDescription(await page.createOffer());
  toDaemon({ kind: "offer", sdp: page.localDescription!.sdp });

  const until = async (f: () => boolean, ms = 25_000) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 50)); return f(); };
  check(await until(() => attached.length === 1), "the data channel opened with both ends restricted to TURN candidates");
  if (attached.length) {
    const big = "é€😀 ".repeat(20_000);
    for (const p of chunkMessage(big, 1)) dc.send(p);
    check(await until(() => inbound.length === 1) && inbound[0] === big, "a 100 KB message crosses coturn page → daemon");
    attached[0].send(big);
    check(await until(() => got.length === 1) && got[0] === big, "and daemon → page");
  }
  check(candidates.length > 0 && candidates.every((c) => / typ relay/.test(c)), "every candidate the daemon offered is a relay candidate");
  daemon.end();
  page.close();
} catch (e) {
  console.log("ERROR", e instanceof Error ? e.message : e);
  failed++;
} finally {
  const logs = await $`docker logs ${NAME}`.quiet().nothrow().text();
  if (failed) console.log("coturn:\n" + logs.split("\n").slice(-25).join("\n"));
  await $`docker rm -f ${NAME}`.quiet().nothrow();
}
log(failed ? `${failed} CHECK(S) FAILED` : "ALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
