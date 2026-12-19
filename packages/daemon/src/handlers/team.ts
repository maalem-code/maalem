import { checksGate, describeGate, foldChecks, validateSetting } from "@maalem/protocol";
import { can } from "../auth.js";
import type { Handlers } from "./types.js";

/** People, settings, and the hand-over to extensions. */
export const teamHandlers: Handlers<"user_create" | "user_update" | "user_rotate" | "user_revoke" | "setting_set" | "ext"> = {
  user_create(m, { app, me, reply }) {
    const { user, token } = app.team.create(me, m);
    app.pushUsers();
    reply({ t: "user_token", userId: user.id, name: user.name, token });
  },
  user_update(m, { app, me }) {
    app.team.update(me, m.id, { name: m.name, email: m.email, role: m.role });
    app.pushUsers();
    for (const [w, u] of app.who) if (u.id === m.id) app.send(w, { t: "me", user: app.store.getUser(m.id)! });
  },
  user_rotate(m, { app, me, ws, reply }) {
    const token = app.team.rotate(me, m.id);
    app.dropUser(m.id, m.id === me.id ? ws : undefined);
    reply({ t: "user_token", userId: m.id, name: app.store.getUser(m.id)!.name, token });
  },
  user_revoke(m, { app, me }) {
    app.team.revoke(me, m.id);
    app.dropUser(m.id);
    app.pushUsers();
  },
  setting_set(m, { app, me }) {
    const def = app.settingSchema().find((d) => d.key === m.key);
    if (!def) throw new Error(`unknown setting ${m.key}`);
    if (!def.scopes.includes(m.scope)) throw new Error(`${m.key} cannot be set at the ${m.scope} scope`);
    if (m.scope !== "user" && !can.manageRepos(me)) throw new Error("only an admin can change application and workspace settings");
    let owner = "";
    if (m.scope === "user") owner = me.id;
    if (m.scope === "workspace") owner = app.workspaceById(m.workspaceId ?? "").id;
    app.store.setSetting(m.scope, owner, m.key, m.value === null ? null : validateSetting(def, m.value));
    app.pushSettings(m.scope === "user" ? { user: me.id } : undefined);
  },
  async ext(m, { app, me, ws }) {
    const scope = app.scopes.get(ws);
    const inScope = (workspaceId: string | undefined) => scope === undefined || (workspaceId !== undefined && workspaceId === scope);
    const workspace = scope ? app.store.listWorkspaces().find((w) => w.id === scope) : undefined;
    await app.extHost.handle(m.ext, m.type, m.data, {
      user: me,
      ...(scope !== undefined ? { workspaceId: scope } : {}),
      reply: (type, data) => app.send(ws, { t: "ext", ext: m.ext, type, data }),
      repos: () => app.store.listRepos().filter((r) => scope === undefined || workspace?.repoIds.includes(r.id)).map((r) => ({ id: r.id, name: r.name, path: r.path })),
      sessionDirs: (id) => {
        const s = app.sessions.get(id);
        return s && inScope(s.workspaceId) ? app.sessionDirs(s) : [];
      },
      delivery: (repoId, branch) => {
        const owner = [...app.sessions.values()].find((s) => inScope(s.workspaceId) && s.workspaceId !== undefined && s.mounts.some((x) => x.repoId === repoId && x.branch === branch));
        const mount = owner?.mounts.find((x) => x.repoId === repoId && x.branch === branch);
        return {
          check() {
            if (!owner || !mount || !owner.workspaceId || !app.workspaceSetting<boolean>(owner.workspaceId, "checks.requireForMerge")) return;
            const defs = app.store.listChecks().filter((c) => c.workspaceId === owner.workspaceId);
            const gate = checksGate(defs, foldChecks(owner.events), mount.name);
            if (!gate.ok) throw new Error(`checks are not green : ${describeGate(gate)}`);
          },
          record(action, detail) {
            owner?.note("delivery", { action, ...(mount ? { mount: mount.name } : {}), by: me.id, forge: m.ext, ...(detail ? { message: detail.slice(0, 300) } : {}) });
          },
        };
      },
    });
  },
};
