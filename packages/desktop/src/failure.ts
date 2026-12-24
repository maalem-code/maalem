/**
 * What the app shows when it has no daemon to show: a small page in a window of its own. Not an error box: the system's boxes hold up the
 * whole app until somebody clicks, "Quit" from the menu or the Dock included. No Electron here: the glue is in main.ts.
 */

/** The daemon ends with this code when its data was written by a newer Maalem (`NEWER_DATA_EXIT` in packages/daemon/src/store/migrations.ts). */
export const NEWER_DATA_EXIT = 3;

export type Failure = { kind: "newer-data"; version: string } | { kind: "start"; reason: string } | { kind: "stopped"; code: number | null };
export type FailureAction = "update" | "retry" | "quit";

/** The page has no script: its buttons are links, which the window takes for orders instead of following them. */
const ORDER = "https://maalem.invalid/";
const ACTIONS: FailureAction[] = ["update", "retry", "quit"];
export const actionOf = (url: string): FailureAction | undefined => ACTIONS.find((a) => url === ORDER + a);

const TEXTS = {
  fr: {
    newer: "Mettez Maalem à jour",
    newerDetail: (v: string) => `Vos données ont été écrites par une version plus récente de Maalem. Celle-ci (${v}) ne sait pas les lire et n'y a pas touché : vos sessions sont intactes.`,
    start: "Maalem n'a pas pu démarrer",
    startDetail: "Le programme qui fait tourner vos sessions ne s'est pas lancé.",
    stopped: "Maalem s'est arrêté",
    stoppedDetail: (c: number | null) => `Le programme qui fait tourner vos sessions s'est arrêté sans prévenir${c === null ? "" : ` (code ${c})`}. Vos sessions sont enregistrées.`,
    update: "Mettre à jour",
    retry: "Réessayer",
    quit: "Quitter",
  },
  en: {
    newer: "Update Maalem",
    newerDetail: (v: string) => `Your data was written by a newer version of Maalem. This one (${v}) cannot read it and has not touched it: your sessions are intact.`,
    start: "Maalem could not start",
    startDetail: "The program that runs your sessions did not start.",
    stopped: "Maalem stopped",
    stoppedDetail: (c: number | null) => `The program that runs your sessions stopped unexpectedly${c === null ? "" : ` (code ${c})`}. Your sessions are saved.`,
    update: "Update",
    retry: "Try again",
    quit: "Quit",
  },
};

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function failurePage(f: Failure, locale: string): string {
  const lang = /^fr\b/i.test(locale) ? "fr" : "en";
  const t = TEXTS[lang];
  const [title, detail, reason, action] =
    f.kind === "newer-data" ? [t.newer, t.newerDetail(f.version), "", "update" as const]
    : f.kind === "start" ? [t.start, t.startDetail, f.reason, "retry" as const]
    : [t.stopped, t.stoppedDetail(f.code), "", "retry" as const];
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(title)}</title>
<style>
:root{color-scheme:dark}body{margin:0;padding:28px 32px;box-sizing:border-box;min-height:100vh;display:flex;flex-direction:column;gap:12px;background:#0a0a0a;color:#fafafa;font:14px/1.5 system-ui,sans-serif}
h1{margin:0;font-size:18px}p{margin:0;color:#a1a1aa}pre{margin:0;padding:8px 10px;border-radius:6px;background:#18181b;color:#d4d4d8;font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:90px;overflow:auto;user-select:text}
nav{margin-top:auto;display:flex;justify-content:flex-end;gap:8px}a{padding:6px 14px;border-radius:6px;border:1px solid #3f3f46;color:inherit;text-decoration:none}a.main{background:#fafafa;border-color:#fafafa;color:#0a0a0a}a:focus-visible{outline:2px solid #60a5fa;outline-offset:2px}
</style>
<h1>${escape(title)}</h1><p>${escape(detail)}</p>${reason ? `<pre>${escape(reason)}</pre>` : ""}
<nav><a href="${ORDER}quit">${t.quit}</a><a class="main" href="${ORDER}${action}">${t[action]}</a></nav></html>`;
}
