import { forbidden } from "@maalem/protocol";
import { can } from "../auth.js";
import type { Handlers } from "./types.js";

/** The daemon's link to a hosted service: admin only, because it lets a person reach this machine from outside. */
export const relayHandlers: Handlers<"relay_connect" | "relay_disconnect"> = {
  async relay_connect(m, { app, me }) {
    if (!can.manageRepos(me)) throw forbidden("only an admin can attach this daemon to a hosted service");
    await app.relay.pair(m.url, me.id);
  },
  async relay_disconnect(_m, { app, me }) {
    if (!can.manageRepos(me)) throw forbidden("only an admin can detach this daemon from the hosted service");
    await app.relay.disconnect();
  },
};
