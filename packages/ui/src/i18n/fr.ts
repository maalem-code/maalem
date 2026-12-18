/**
 * French messages: the source of truth for keys. `en.ts` must have exactly the same shape (the compiler checks it), and
 * the audit (`bun run i18n:audit`) lists the strings that are still written in components instead of here.
 *
 * The messages are split by area in `messages/<area>.fr.ts` (and `.en.ts`); each file owns its own top-level namespaces,
 * `merge` refuses two files that own the same one.
 *
 * Conventions: keys are grouped by the place they appear (`nav`, `composer`, `session`…), never by the word itself;
 * a message with a variable uses `{name}`; plurals use `a | b` with `{count}` (vue-i18n picks by `count`).
 */
import { shellFr } from "./messages/shell.fr";
import { workspaceFr } from "./messages/workspace.fr";
import { reviewFr } from "./messages/review.fr";
import { transcriptFr } from "./messages/transcript.fr";
import { miscFr } from "./messages/misc.fr";
import { extFr } from "./messages/ext.fr";
import { auditFr } from "./messages/audit.fr";
import { coreFr } from "./messages/core.fr";
import { textFr } from "./messages/text.fr";

type Intersect<U> = (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void ? I : never;
export function merge<T extends object[]>(...parts: T): Intersect<T[number]> {
  const out: Record<string, unknown> = {};
  for (const p of parts) for (const [k, v] of Object.entries(p)) {
    if (k in out) throw new Error(`i18n: namespace "${k}" is defined by two message files`);
    out[k] = v;
  }
  return out as Intersect<T[number]>;
}
export const fr = merge(coreFr, textFr, shellFr, workspaceFr, reviewFr, transcriptFr, miscFr, extFr, auditFr);
export type Messages = typeof fr;
