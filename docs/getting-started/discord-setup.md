# Set up the Discord application

dcdj runs as your own Discord bot, so you need a Discord application for it. This takes about five minutes in the [Discord Developer Portal](https://discord.com/developers/applications).

You will end up with:

| Value | Where it goes | Needed for |
|---|---|---|
| Bot token | `DISCORD_TOKEN` in `.env` | Always |
| Client secret | `DISCORD_CLIENT_SECRET` in `.env` | The web console (optional) |
| Your Discord user ID | `OWNER_IDS` in `.env` | The owner page of the web console (optional) |

> Treat the bot token and the client secret like passwords. Put them only in `.env`. If one ends up in a chat, a screenshot or a git commit, reset it in the Developer Portal right away.

## 1. Create the application

1. Open the [Developer Portal](https://discord.com/developers/applications) and click **New Application**.
2. Give it a name. This is the name people see on the bot, and you can change it later.
3. On **General Information**, you can set an icon and a description.

## 2. Get the bot token

1. Open the **Bot** page.
2. Click **Reset Token** and copy the token. Discord shows it only once.
3. Put it in `.env`:

   ```sh
   DISCORD_TOKEN=paste-the-token-here
   ```

dcdj needs no privileged gateway intents. Leave **Presence Intent**, **Server Members Intent** and **Message Content Intent** off.

### Keep the bot private (recommended)

By default anyone with the invite link can add your bot to their server. To allow only yourself:

1. On the **Installation** page, set **Install Link** to **None** and save. Discord refuses to make a bot private while a default install link is set.
2. On the **Bot** page, turn **Public Bot** off.

## 3. Invite the bot to your server

Copy the **Application ID** from **General Information** and open this link, with `<APPLICATION_ID>` replaced:

```
https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=3165184
```

Pick your server and confirm. You need the **Manage Server** permission there.

The link asks for these permissions:

- View Channels
- Send Messages
- Embed Links
- Connect
- Speak

The slash commands show up once dcdj is running. They are registered globally, so the first registration can take a while to appear. Reload Discord (Ctrl+R) if they don't show up.

## 4. Web console login (optional)

The web console uses "Log in with Discord". Skip this step if you only want the slash commands. The console stays off until `DISCORD_CLIENT_SECRET` is set.

1. Open the **OAuth2** page.
2. Under **Redirects**, add the address your console will use, followed by `/auth/callback`:
   - `https://dcdj.example.com/auth/callback` for a console on your own domain
   - `http://localhost:3235/auth/callback` for a console you only open on the host itself

   [Expose the web console](../self-hosting/web-console-access.md) explains which address to use.
3. Click **Reset Secret** under **Client Secret**, then copy the secret into `.env`:

   ```sh
   DISCORD_CLIENT_SECRET=paste-the-secret-here
   ```

The console asks Discord only for the `identify` scope. It never sees which other servers a user is in.

## 5. Find your user ID (optional)

`OWNER_IDS` lists who may open the owner page of the web console. That page sets limits and defaults, and lists every server the bot is in.

1. In Discord, open **User Settings → Advanced** and turn on **Developer Mode**.
2. Right-click your name and choose **Copy User ID**.
3. Put it in `.env`. Separate several IDs with commas.

   ```sh
   OWNER_IDS=123456789012345678
   ```

## Next

Continue with [Install dcdj](../self-hosting/install.md).
