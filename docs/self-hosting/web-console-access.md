# Expose the web console

The web console lets people control playback from a browser: search, the queue, playlists, lyrics, charts and settings. The bot serves it, so there is nothing extra to install. You only decide how browsers reach it.

The examples use `dcdj.example.com`. Replace it with your own domain.

## How it fits together

- Docker Compose publishes the console on `127.0.0.1:3235` only. Programs on the host itself can reach it; other machines cannot. **Don't change this to `3235:3235`**: that would expose the console without HTTPS to your whole network.
- Browsers reach it through something running on the host: a browser on the host itself, a reverse proxy such as Caddy, or a tunnel such as Cloudflare Tunnel.
- `PUBLIC_URL` is the address people type into the browser. It must use `https`, except for `localhost`. Discord accepts plain `http` redirects only for `localhost`, and login cookies must not travel in clear text.

## Common steps

Whichever option you pick:

1. Add `PUBLIC_URL` + `/auth/callback` as a redirect on the **OAuth2** page of the Developer Portal. See [Discord setup, step 4](../getting-started/discord-setup.md#4-web-console-login-optional).
2. Set these in `.env`:

   ```sh
   DISCORD_CLIENT_SECRET=the-oauth2-client-secret
   PUBLIC_URL=https://dcdj.example.com
   ```

3. Run `docker compose up -d`. `docker compose run --rm bot check-config` prints the console address and the redirect it expects.
4. Open `PUBLIC_URL` and log in with Discord. `/web` in Discord posts the link to the current server's console.

## Option A: only on the host itself

The simplest setup, if you browse on the machine that runs dcdj. `PUBLIC_URL` already defaults to `http://localhost:3235`, so only add:

```sh
TRUST_PROXY=0
```

Redirect in the Developer Portal: `http://localhost:3235/auth/callback`.

To use it from another computer, forward the port over SSH and open `http://localhost:3235` there:

```sh
ssh -L 3235:127.0.0.1:3235 you@your-server
```

Other devices on your network, like phones, cannot use this option, because the console needs `https` for any address other than `localhost`. Use option B or C for them.

## Option B: Caddy with your own domain

[Caddy](https://caddyserver.com/) is a web server that gets and renews HTTPS certificates by itself. Use this when the host has a public IP address, or when you can forward ports 80 and 443 to it.

1. Point a DNS `A` (or `AAAA`) record for `dcdj.example.com` at the host's public address.
2. Allow ports 80 and 443 through the firewall and your router.
3. [Install Caddy](https://caddyserver.com/docs/install) on the host, and put this in `/etc/caddy/Caddyfile`:

   ```caddyfile
   dcdj.example.com {
       reverse_proxy 127.0.0.1:3235
   }
   ```

4. Reload Caddy: `sudo systemctl reload caddy`.
5. In `.env`:

   ```sh
   PUBLIC_URL=https://dcdj.example.com
   TRUST_PROXY=1
   ```

If you also put Cloudflare's proxy (the orange cloud) in front of Caddy, there are two proxies: set `TRUST_PROXY=2`.

Live updates use server-sent events. Caddy passes them through without extra settings. With nginx, turn off `proxy_buffering` for the console.

## Option C: Cloudflare Tunnel

[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) needs no public IP and no open ports, and Cloudflare handles HTTPS. You need a domain on Cloudflare.

1. In the Cloudflare dashboard, open **Zero Trust → Networks → Tunnels** and create a tunnel. Install the `cloudflared` connector on the host as it shows you.
2. Add a published application route: hostname `dcdj.example.com`, service `http://localhost:3235`.

   `cloudflared` runs on the host, outside the Compose network, so the service is `localhost`, not `bot`.

3. In `.env`:

   ```sh
   PUBLIC_URL=https://dcdj.example.com
   TRUST_PROXY=1
   ```

## `TRUST_PROXY`

The console rate-limits requests per user, and per client address before login. It takes the client address from the `X-Forwarded-For` header, but only from the number of proxies set in `TRUST_PROXY`. Set it to the number of proxies between the browser and the bot:

| Setup | `TRUST_PROXY` |
|---|---|
| Browser on the host, no proxy (option A) | `0` |
| Caddy, nginx or Cloudflare Tunnel (options B and C) | `1` |
| Cloudflare's proxy in front of Caddy | `2` |

A value that is too high lets clients fake their address and get around the rate limits. A value that is too low makes every user share the proxy's address, and so one shared limit.

## Who can do what

Logging in only proves who someone is. What they can do is checked against Discord on every request:

| Who | What they can do |
|---|---|
| Members of a server the bot is in | See the queue and what is playing, search |
| Members in the **same voice channel** as the bot | Add songs and control playback. With a DJ role set, see [DJ role](../usage.md#dj-role). |
| Members with the **Manage Server** permission | Change that server's settings |
| Users in `OWNER_IDS` | Open the owner page |
| Anyone else | Gets "not found", as if the server did not exist |

Leaving the server or the voice channel takes effect at once; nobody has to wait for a login to expire.

## Security notes

- The console asks Discord only for the `identify` scope, uses PKCE, and revokes Discord's access token right after reading who the user is. It stores no Discord tokens. A login is a signed `httpOnly` cookie, valid for 7 days.
- Every request that changes something must carry an `Origin` header equal to `PUBLIC_URL`.
- A strict Content Security Policy allows scripts and styles only from the console itself.
- Song covers go through the bot's own `/api/cover` proxy, so browsers never connect to the sites the songs come from.
- Logs record the route, status and timing of each request; never cookies, login codes or query strings.
