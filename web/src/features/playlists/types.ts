import type { Placement } from '@/api/client.ts'
import type { QueueingHost } from '@/hooks/useQueueing.ts'
import type { Guild } from '@/types.ts'

/** What the guild page lends a playlist page: how to queue (and whether the viewer may), and which servers there are. */
export interface PlaylistHost extends QueueingHost {
  /** The server whose page this is: public playlists are the ones shared to it. */
  guildId: string
  /** The servers the viewer and the bot share: where a playlist can be shared to. */
  guilds: readonly Guild[]
  /** The server resolves Spotify links (`features.spotify`): without it a Spotify link cannot be imported. */
  spotifyEnabled: boolean
}

export type { Placement }
