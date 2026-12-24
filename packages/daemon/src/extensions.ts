import { existsSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { agentId, type AgentSummary, ExtensionSummary, SettingDef, UserInfo } from "@maalem/protocol";
import type { AgentProvider, DaemonContributions, DaemonExtension, ExtRequest } from "@maalem/ext-api";
import { z } from "zod";

/**
 * `<data>/config.json`:
 *
 *   { "extensions": {
 *       "disable":  ["android"],            // built-in extensions to leave out
 *       "external": ["my-extension"],       // folders of <data>/extensions/ that may run (they execute code: opt in one by one)
 *       "config":   { "acp-custom": { … } } // handed to each extension as ctx.config
 *   } }
 */
const ConfigFile = z.object({
  extensions: z
    .object({
      disable: z.array(z.string()).default([]),
      external: z.array(z.string()).default([]),
      config: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
    })
    .default({ disable: [], external: [], config: {} }),
});
export type ExtensionsConfig = z.infer<typeof ConfigFile>["extensions"];

export async function readConfig(dataDir: string): Promise<ExtensionsConfig> {
  try {
    return ConfigFile.parse(JSON.parse(await readFile(path.join(dataDir, "config.json"), "utf8"))).extensions;
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return ConfigFile.parse({}).extensions;
    throw new Error(`${path.join(dataDir, "config.json")}: ${e instanceof Error ? e.message : e}`);
  }
}

const Manifest = z.object({
  id: agentId,
  name: z.string().min(1).max(80),
  version: z.string().max(30),
  description: z.string().max(300).optional(),
  /** Daemon module and UI module, relative to the extension folder. Either may be missing. */
  daemon: z.string().max(200).optional(),
  ui: z.string().max(200).optional(),
});

interface Loaded {
  info: ExtensionSummary;
  contrib: DaemonContributions;
  dir?: string;
}

/** The daemon half of the extension system: loads extensions, keeps what they contribute, and routes messages to them. */
export class ExtensionHost {
  private loaded = new Map<string, Loaded>();
  private settingsCache: SettingDef[] | undefined;
  private failed: ExtensionSummary[] = [];

  constructor(private opts: { dataDir: string; sessionDirs: (sessionId: string) => string[]; repos: () => { id: string; name: string; path: string }[]; log?: (m: string) => void }) {}

  private log = (m: string) => this.opts.log?.(m);

  /** Activate the built-in extensions (minus the disabled ones), then the external ones the config opts into. */
  async load(builtins: DaemonExtension[], config: ExtensionsConfig): Promise<void> {
    for (const ext of builtins) {
      if (config.disable.includes(ext.id)) continue;
      await this.activate(ext, true, config.config[ext.id] ?? {});
    }
    for (const id of config.external) {
      if (!agentId.safeParse(id).success) {
        this.fail({ id, name: id, version: "?", builtin: false }, "invalid extension id");
        continue;
      }
      const dir = path.join(this.opts.dataDir, "extensions", id);
      try {
        const manifest = Manifest.parse(JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8")));
        if (manifest.id !== id) throw new Error(`manifest id "${manifest.id}" does not match the folder`);
        const base = { id, name: manifest.name, version: manifest.version, ...(manifest.description ? { description: manifest.description } : {}), builtin: false };
        const ui = manifest.ui ? `/api/ext/${id}/assets/${manifest.ui}` : undefined;
        if (manifest.daemon) {
          const file = path.join(dir, manifest.daemon);
          if (!(await this.inside(dir, file))) throw new Error("the daemon module is outside the extension folder");
          const mod = (await import(pathToFileURL(file).href)) as { default?: DaemonExtension };
          if (!mod.default || mod.default.id !== id) throw new Error("the daemon module must default-export an extension with the same id");
          await this.activate(mod.default, false, config.config[id] ?? {}, dir, ui);
        } else {
          this.loaded.set(id, { info: { ...base, ...(ui ? { ui } : {}) }, contrib: {}, dir });
          this.settingsCache = undefined;
        }
      } catch (e) {
        this.fail({ id, name: id, version: "?", builtin: false }, e instanceof Error ? e.message : String(e));
      }
    }
  }

  private async inside(dir: string, file: string) {
    const [d, f] = await Promise.all([realpath(dir), realpath(file).catch(() => "")]);
    return !!f && f.startsWith(d + path.sep);
  }
  private fail(info: ExtensionSummary, error: string) {
    this.log(`extension ${info.id}: ${error}`);
    this.failed.push({ ...info, error });
  }

  private async activate(ext: DaemonExtension, builtin: boolean, config: Record<string, unknown>, dir?: string, ui?: string) {
    const info: ExtensionSummary = { id: ext.id, name: ext.name, version: ext.version, ...(ext.description ? { description: ext.description } : {}), builtin, ...(ui ? { ui } : {}) };
    try {
      if (!agentId.safeParse(ext.id).success) throw new Error("invalid extension id");
      if (this.loaded.has(ext.id)) throw new Error("duplicate extension id");
      const contrib = await ext.activate({ dataDir: this.opts.dataDir, config, log: (m) => this.log(`[${ext.id}] ${m}`), sessionDirs: this.opts.sessionDirs, repos: this.opts.repos });
      for (const s of contrib.settings ?? []) {
        if (!s.key.startsWith(`${ext.id}.`)) throw new Error(`setting "${s.key}" must start with "${ext.id}."`);
      }
      for (const a of contrib.agents ?? []) {
        if (!agentId.safeParse(a.id).success) throw new Error(`invalid agent id "${a.id}"`);
        if (this.provider(a.id)) throw new Error(`agent "${a.id}" is already provided by another extension`);
      }
      this.loaded.set(ext.id, { info, contrib, ...(dir ? { dir } : {}) });
    this.settingsCache = undefined;
    } catch (e) {
      this.fail(info, e instanceof Error ? e.message : String(e));
    }
  }

  summaries(): ExtensionSummary[] {
    return [...[...this.loaded.values()].map((l) => l.info), ...this.failed];
  }

  /** The settings contributed by the loaded extensions. */
  settings(): SettingDef[] {
    // asked for on every settings message and every setting read: only loading an extension changes it
    return (this.settingsCache ??= [...this.loaded.values()].flatMap((l) => l.contrib.settings ?? []));
  }

  providers(): AgentProvider[] {
    return [...this.loaded.values()].flatMap((l) => l.contrib.agents ?? []);
  }
  provider(id: string): AgentProvider | undefined {
    return this.providers().find((p) => p.id === id);
  }
  async agents(): Promise<AgentSummary[]> {
    const out: AgentSummary[] = [];
    for (const l of this.loaded.values()) {
      for (const a of l.contrib.agents ?? []) {
        const av = (await a.availability?.().catch((e) => ({ ok: false as const, reason: String(e) }))) ?? { ok: true as const };
        out.push({ id: a.id, label: a.label, ...(a.description ? { description: a.description } : {}), extension: l.info.id, available: av.ok, ...(a.history ? { hasHistory: true } : {}), ...(av.ok ? {} : { reason: av.reason }) });
      }
    }
    return out;
  }

  /** Run a client message for an extension; the answer goes through `req.reply`. Unknown targets are errors. */
  async handle(extId: string, type: string, data: unknown, req: ExtRequest): Promise<void> {
    const h = this.loaded.get(extId)?.contrib.handlers?.[type];
    if (!h) throw new Error(`extension "${extId}" does not handle "${type}"`);
    await h(data, req);
  }

  /** Which of the extensions' Preview tabs have something to show for a session working in these folders. */
  async previewRelevance(dirs: string[]): Promise<Map<string, boolean>> {
    const all = [...this.loaded.values()].flatMap((l) => Object.entries(l.contrib.previews ?? {}).map(([tab, relevant]) => ({ key: `ext:${l.info.id}:${tab}`, relevant })));
    // a detector that fails hides nothing
    return new Map(await Promise.all(all.map(async ({ key, relevant }) => [key, await Promise.resolve().then(() => relevant(dirs)).catch(() => true)] as const)));
  }

  route(extId: string, name: string) {
    return this.loaded.get(extId)?.contrib.routes?.[name];
  }

  /** Absolute path of a file served from an external extension's folder, or undefined. */
  async asset(extId: string, rel: string): Promise<string | undefined> {
    const l = this.loaded.get(extId);
    if (!l?.dir) return undefined;
    const file = path.join(l.dir, rel);
    return existsSync(file) && (await this.inside(l.dir, file)) ? file : undefined;
  }

  async dispose() {
    for (const l of this.loaded.values()) await Promise.resolve(l.contrib.dispose?.()).catch(() => {});
  }
}
export type { UserInfo };
