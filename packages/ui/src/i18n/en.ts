import type { Messages } from "./fr";
import { merge } from "./fr";
import { coreEn } from "./messages/core.en";
import { textEn } from "./messages/text.en";
import { shellEn } from "./messages/shell.en";
import { workspaceEn } from "./messages/workspace.en";
import { reviewEn } from "./messages/review.en";
import { transcriptEn } from "./messages/transcript.en";
import { miscEn } from "./messages/misc.en";
import { extEn } from "./messages/ext.en";
import { auditEn } from "./messages/audit.en";

/** English messages. Same shape as `fr.ts`: a missing or extra key is a type error. */
export const en: Messages = merge(coreEn, textEn, shellEn, workspaceEn, reviewEn, transcriptEn, miscEn, extEn, auditEn);
