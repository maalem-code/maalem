import { z } from "zod";

/** An agent or extension id: what an extension declares, lowercase with dashes. */
export const agentId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
/** The agent preselected when nothing says otherwise (the setting `sessions.defaultAgent` overrides it). */
export const DEFAULT_AGENT = "claude-code";

/** The one admin predicate: the daemon's `can.*` and the page's `isAdmin` both use it. */
export const isAdminRole = (role: string | undefined): boolean => role === "admin";

/** Length of the reason an admin gives to merge past a red checks gate (the schema, the daemon and the form agree). */
export const OVERRIDE_REASON_MIN = 3;
export const OVERRIDE_REASON_MAX = 500;
