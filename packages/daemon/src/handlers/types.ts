import type { ClientMessage, ServerMessage, UserInfo } from "@maalem/protocol";
import type { WebSocket } from "ws";
import type { App } from "../app.js";
import type { Session } from "../session.js";

/** What a handler gets besides the message. */
export interface Call {
  app: App;
  ws: WebSocket;
  /** The account behind the page, re-read for this message (a role change applies at once). */
  me: UserInfo;
  /** The session the message names. Present for every message that carries a `session` field (checked before the handler runs). */
  s: Session;
  /** Reports an error to this page only; for work that goes on after the handler returned. */
  fail: (err: unknown) => void;
  reply: (msg: ServerMessage) => void;
}

type Type = ClientMessage["t"];
export type Msg<K extends Type> = Extract<ClientMessage, { t: K }>;
export type Handler<K extends Type> = (m: Msg<K>, c: Call) => unknown;
/** One handler per message type; the compiler refuses a group that names a type the protocol does not have. */
export type Handlers<K extends Type> = { [P in K]: Handler<P> };
