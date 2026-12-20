import type { GithubProfile } from "./store.js";

export interface GithubConfig {
  clientId: string;
  clientSecret: string;
  /** Overridable so tests (and GitHub Enterprise) can point somewhere else. */
  authorizeUrl?: string;
  tokenUrl?: string;
  apiUrl?: string;
  fetch?: typeof fetch;
}

/**
 * GitHub's web sign-in flow. Only the identity is asked for (no `repo` scope: the service never touches code, it just needs to know
 * who is who). The access token is used once to read the profile and then dropped.
 */
export class GithubOAuth {
  private readonly c: Required<Omit<GithubConfig, "fetch">> & { fetch: typeof fetch };
  constructor(c: GithubConfig) {
    this.c = {
      authorizeUrl: "https://github.com/login/oauth/authorize",
      tokenUrl: "https://github.com/login/oauth/access_token",
      apiUrl: "https://api.github.com",
      fetch,
      ...c,
    };
  }

  authorizeUrl(state: string, redirectUri: string): string {
    const u = new URL(this.c.authorizeUrl);
    u.searchParams.set("client_id", this.c.clientId);
    u.searchParams.set("redirect_uri", redirectUri);
    u.searchParams.set("state", state);
    u.searchParams.set("scope", "read:user");
    u.searchParams.set("allow_signup", "true");
    return u.toString();
  }

  /** Trades the code from the callback for who the person is. */
  async profileFor(code: string, redirectUri: string): Promise<GithubProfile> {
    const tokenRes = await this.c.fetch(this.c.tokenUrl, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ client_id: this.c.clientId, client_secret: this.c.clientSecret, code, redirect_uri: redirectUri }),
    });
    if (!tokenRes.ok) throw new Error(`GitHub refused the code (${tokenRes.status})`);
    const tok = (await tokenRes.json()) as { access_token?: string; error?: string; error_description?: string };
    if (!tok.access_token) throw new Error(`GitHub refused the code: ${tok.error_description ?? tok.error ?? "no token"}`);
    const userRes = await this.c.fetch(`${this.c.apiUrl}/user`, { headers: { authorization: `Bearer ${tok.access_token}`, accept: "application/vnd.github+json", "user-agent": "maalem-relay" } });
    if (!userRes.ok) throw new Error(`GitHub did not give the profile (${userRes.status})`);
    const u = (await userRes.json()) as { id?: number; login?: string; name?: string | null; avatar_url?: string };
    if (typeof u.id !== "number" || typeof u.login !== "string") throw new Error("GitHub answered with an unexpected profile");
    return { id: u.id, login: u.login, ...(u.name ? { name: u.name } : {}), ...(u.avatar_url ? { avatarUrl: u.avatar_url } : {}) };
  }
}
