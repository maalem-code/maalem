import type { DaemonExtension } from "@maalem/ext-api";
import acpCustom from "@maalem/ext-acp-custom/daemon";
import android from "@maalem/ext-android/daemon";
import claudeCode from "@maalem/ext-claude-code/daemon";
import git from "@maalem/ext-git/daemon";
import github from "@maalem/ext-github/daemon";
import gitlab from "@maalem/ext-gitlab/daemon";

/**
 * The extensions that ship with Maalem. To add one: create `extensions/<id>/`, list it in the daemon's
 * dependencies, and add it here (and to the UI's `extensions.ts` if it has a UI half).
 */
export const BUILTIN: DaemonExtension[] = [claudeCode, acpCustom, android, git, github, gitlab];

/** The agent used when a session does not name one. */
export const DEFAULT_AGENT = "claude-code";
