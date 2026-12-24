import type { ClientMessage } from "@maalem/protocol";
import { historyHandlers } from "./history.js";
import { previewHandlers } from "./preview.js";
import { webHandlers } from "./web.js";
import { relayHandlers } from "./relay.js";
import { reviewHandlers } from "./review.js";
import { sessionHandlers } from "./session.js";
import { taskHandlers } from "./task.js";
import { teamHandlers } from "./team.js";
import { uiHandlers } from "./ui.js";
import type { Handlers } from "./types.js";
import { workspaceHandlers } from "./workspace.js";

/**
 * What each client message does. The type is the exhaustiveness check: a message added to the protocol without a
 * handler here (or a handler for a message that no longer exists) fails `bun run typecheck`.
 */
export const handlers: Handlers<ClientMessage["t"]> = {
  ...sessionHandlers,
  ...workspaceHandlers,
  ...taskHandlers,
  ...reviewHandlers,
  ...previewHandlers,
  ...webHandlers,
  ...teamHandlers,
  ...historyHandlers,
  ...relayHandlers,
  ...uiHandlers,
};
export type { Call } from "./types.js";
