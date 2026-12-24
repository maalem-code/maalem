import { parseSpecText, summarizeOpenApi } from "../openapi.js";
import { previewState } from "../preview-panels.js";
import { attributePorts, dockerAct, dockerContainers, httpCall, listeningPorts } from "../preview.js";
import type { Handlers } from "./types.js";

/** What a session produced: running ports and containers, and the API client. */
export const previewHandlers: Handlers<"preview_scan" | "preview_state" | "docker_logs" | "docker_action" | "api_load" | "api_request"> = {
  async preview_scan(_m, { app, s, reply }) {
    const dirs = app.sessionDirs(s);
    const [ports, docker] = await Promise.all([listeningPorts(), dockerContainers(dirs)]);
    reply({ t: "preview", session: s.id, ...attributePorts(ports, dirs, [app.port]), docker });
  },
  async preview_state(_m, { app, s, reply }) {
    const dirs = app.sessionDirs(s);
    const [ports, docker, relevant] = await Promise.all([listeningPorts(), dockerContainers(dirs), app.previewRelevance(dirs)]);
    const serving = attributePorts(ports, dirs, [app.port]).mine.length > 0 || (docker.ok && docker.containers.some((c) => c.mine));
    reply({ t: "preview_state", session: s.id, ...previewState(s.events, serving, relevant) });
  },
  async docker_logs(m, { app, s, reply }) {
    reply({ t: "container_logs", session: s.id, container: m.container, text: await dockerAct(m.container, "logs", app.sessionDirs(s)) });
  },
  async docker_action(m, { app, s, reply }) {
    await dockerAct(m.container, m.action, app.sessionDirs(s));
    const dirs = app.sessionDirs(s);
    reply({ t: "preview", session: s.id, ...attributePorts(await listeningPorts(), dirs, [app.port]), docker: await dockerContainers(dirs) });
  },
  async api_load(m, { app, s, reply }) {
    let text: string;
    if (/^https?:\/\//i.test(m.source)) {
      const r = await httpCall({ method: "GET", url: m.source, headers: [{ name: "accept", value: "application/json, application/yaml, */*" }] }, [app.port]);
      if (r.status >= 400 || r.binary) throw new Error(`could not read the document: HTTP ${r.status}`);
      text = r.body;
    } else {
      const f = await s.readWorktreeFile(m.source);
      if (f.binary || f.truncated) throw new Error("not a readable OpenAPI document");
      text = f.content;
    }
    reply({ t: "api_spec", session: s.id, source: m.source, spec: summarizeOpenApi(parseSpecText(text)) });
  },
  async api_request(m, { app, s, reply }) {
    try {
      const result = await httpCall({ method: m.method, url: m.url, headers: m.headers, ...(m.body !== undefined ? { body: m.body } : {}) }, [app.port]);
      reply({ t: "api_response", session: s.id, id: m.id, result });
    } catch (e) {
      reply({ t: "api_response", session: s.id, id: m.id, error: e instanceof Error ? e.message : String(e) });
    }
  },
};
