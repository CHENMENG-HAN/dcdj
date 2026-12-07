import { createHash } from "node:crypto";

export interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
}

/** The three Discord calls the login flow needs, behind an interface so tests can fake them. */
export interface DiscordOAuth {
  authorizeUrl(state: string, codeVerifier: string): string;
  exchangeCode(code: string, codeVerifier: string): Promise<string>;
  fetchUser(accessToken: string): Promise<DiscordUser>;
  /** Best effort: we never keep the access token, so revoke it right after reading the identity. */
  revoke(accessToken: string): Promise<void>;
}

export interface OAuthOptions {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}

const API = "https://discord.com/api/v10";

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function createDiscordOAuth(opts: OAuthOptions): DiscordOAuth {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeout = () => AbortSignal.timeout(10_000);

  return {
    authorizeUrl(state, codeVerifier) {
      const u = new URL("https://discord.com/oauth2/authorize");
      u.search = new URLSearchParams({
        client_id: opts.clientId,
        response_type: "code",
        redirect_uri: opts.redirectUri,
        // Only the identity: membership is checked by the bot itself, so no `guilds` scope is needed.
        scope: "identify",
        state,
        code_challenge: pkceChallenge(codeVerifier),
        code_challenge_method: "S256",
        prompt: "none",
      }).toString();
      return u.toString();
    },

    async exchangeCode(code, codeVerifier) {
      const res = await doFetch(`${API}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: opts.clientId,
          client_secret: opts.clientSecret,
          grant_type: "authorization_code",
          code,
          redirect_uri: opts.redirectUri,
          code_verifier: codeVerifier,
        }),
        signal: timeout(),
      });
      if (!res.ok) throw new Error(`token exchange failed: HTTP ${res.status}`);
      const body = (await res.json()) as { access_token?: unknown };
      if (typeof body.access_token !== "string" || !body.access_token) throw new Error("token exchange returned no access token");
      return body.access_token;
    },

    async fetchUser(accessToken) {
      const res = await doFetch(`${API}/users/@me`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: timeout() });
      if (!res.ok) throw new Error(`user lookup failed: HTTP ${res.status}`);
      const user = (await res.json()) as DiscordUser;
      if (typeof user.id !== "string" || !/^\d{5,25}$/.test(user.id)) throw new Error("user lookup returned an invalid id");
      return user;
    },

    async revoke(accessToken) {
      await doFetch(`${API}/oauth2/token/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: opts.clientId, client_secret: opts.clientSecret, token: accessToken, token_type_hint: "access_token" }),
        signal: timeout(),
      }).catch(() => undefined);
    },
  };
}

export function displayName(u: DiscordUser): string {
  return (u.global_name || u.username).slice(0, 80);
}
