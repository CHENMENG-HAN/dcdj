# Using dcdj

dcdj has two ways in: a few slash commands in Discord for the basics, and the web console for everything else.

## Slash commands

Commands that change playback need you in the same voice channel as the bot. `/play` brings the bot into your voice channel if it is not already in another one on the server.

| Command | What it does |
|---|---|
| `/play <link or search> [next]` | Play a song or add it to the queue. Takes links that `yt-dlp` supports, and search terms. A playlist link adds the whole playlist (up to 100 songs by default). With `next:True` the song plays next instead of at the end of the queue. |
| `/skip`, `/stop`, `/pause`, `/resume` | Basic controls. `/resume` also restores a saved queue when the bot is idle (see [Saved queues](#saved-queues)). |
| `/previous` | Go back one song. If the current song has played for more than 3 seconds, it restarts it instead. Goes back through up to 50 songs played in this session. |
| `/queue`, `/nowplaying` | Show the queue, or the current song and its progress. |
| `/loop <off/track/queue>`, `/shuffle`, `/remove <position>` | Change the queue. |
| `/clear` | Remove every upcoming song; the current one keeps playing. The reply has an **Undo** button that works for 60 seconds. |
| `/seek <time>` | Jump to `90`, `1:30` or `1:02:03`. Takes 2–3 seconds. |
| `/playlist play <playlist> [shuffle] [next]` | Play one of your playlists, your liked songs, or a playlist that another member shared with this server. Playlists are managed in the web console. |
| `/web` | Post the link to this server's web console. |

When a song starts, the bot posts a **Now Playing** message with previous, pause/play, skip, stop and loop buttons.

The bot leaves the voice channel when it has been alone or idle for a while: 5 minutes by default, which each server can change.

### Spotify links

If the instance has [Spotify links enabled](self-hosting/configuration.md#spotify-links), `/play` and the console's search accept Spotify track, album and playlist links. dcdj reads the song list from Spotify and plays a matching song for each one, found just before it is due to play. Now and then the match is a different version of the song.

## Web console

Open it with `/web`, or at the address your instance runs it on, and log in with Discord. It shows only the servers you share with the bot.

![The home page of the web console](assets/home-dark.png)

- **Home**: what is playing, the radio, your liked songs, playlists shared with the server, charts and recent songs. You can reorder or hide each section.
- **Queue**: drag to reorder, play a song next or now, remove songs, save the queue as a playlist.
- **Search**: search, or paste a link, and add the result to the queue.
- **Full-screen player**: the cover with a background drawn from its colors, synced lyrics, who is listening, and recent activity in the room.
- **History** and **Charts**: the last 1,000 songs played in this server, and the most played songs and most active requesters.
- **Playlists** and **Liked songs**: personal, and shared across every server you are in. You can share them with a server, where other members can play or copy them.
- **Music quiz**: a multiple-choice "guess the song" game for everyone in the voice channel.
- **Radio**: endless stations, if the instance has [stations set up](self-hosting/configuration.md#radio).

Press `?` in the console to see the keyboard shortcuts.

### Who can do what

| Who | What they can do |
|---|---|
| Members of the server | See the queue and what is playing, search |
| Members in the bot's voice channel | Add songs and control playback, limited by the [DJ role](#dj-role) if one is set |
| Members with **Manage Server** | Change the server's settings |
| The instance owners (`OWNER_IDS`) | Change limits and defaults for every server, see every server the bot is in |

## Server settings

Members with the **Manage Server** permission change these on the server's settings page in the web console.

### DJ role

A server can choose a DJ role. When it does, a DJ is anyone who has that role, has **Manage Server**, or is the only person in the bot's voice channel.

Everyone else in the voice channel can still:

- add songs to the end of the queue
- pause, resume and go back to the previous song
- skip, remove, move or play now **their own** songs, and songs added by autoplay

Only DJs can stop, clear, shuffle, change the loop mode, seek, play a song next or now, restore or discard a saved queue, and handle other people's songs. The same rules apply to the slash commands, the Now Playing buttons and the web console.

### Autoplay

When the queue runs out, autoplay adds one related song, avoiding the last 50 songs played in the server. It shows "Autoplay" as the requester. It works only for YouTube songs, including Spotify songs, which play from a YouTube match. It does nothing while a loop mode is on, and stops after someone clears or stops the queue, until a song is added again.

Anyone who can control playback can also switch autoplay from the player in the web console (shortcut `A`).

### Volume

The server volume (0–150) applies to everyone in the voice channel, from the next time the bot joins, or at once while it is in a channel. There is no per-user volume control in dcdj: to change only what you hear, right-click the bot in Discord and use **User Volume**.

### Loudness normalization

Evens out the loudness of different songs (EBU R128, using ffmpeg's `loudnorm`), starting from the next song.

### Idle timeout and requester charts

How long the bot waits before leaving an empty or idle channel (60–3600 seconds), and whether the charts show who requested the most songs.

## Saved queues

The bot keeps a snapshot of each server's queue: the voice channel, the current song and its position, the upcoming songs, the loop mode and the volume.

- `/stop`, or a queue that plays to the end, discards the snapshot.
- If the bot leaves because nobody is listening, or the music server restarts, the queue can be restored for 24 hours, with `/resume` or the restore card in the web console. Restoring brings the bot into your voice channel and continues the current song where it stopped.
- After a music server restart, the bot restores the queue by itself if people are still in the voice channel.
- Starting something new (`/play`, adding a song in the console) discards a restorable queue instead of merging with it.

## Languages

dcdj speaks English and Traditional Chinese. Replies to your commands follow your Discord language. Messages everyone in the channel sees, like Now Playing, follow the server's preferred language. The web console follows your browser, and you can change it in the user menu. Every other language gets English.
