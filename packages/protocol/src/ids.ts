import { z } from "zod";

/** An agent or extension id: what an extension declares, lowercase with dashes. */
export const agentId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
/** The agent preselected when nothing says otherwise (the setting `sessions.defaultAgent` overrides it). */
export const DEFAULT_AGENT = "claude-code";
