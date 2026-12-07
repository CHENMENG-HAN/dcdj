/** The choices for "leave when idle", in seconds: 1, 2, 5, 10, 15, 30 and 60 minutes. */
export const IDLE_CHOICES_SECONDS = [60, 120, 300, 600, 900, 1800, 3600] as const

/** The allowed range of each number the owner can set (inclusive), the same the server enforces. */
export const ADMIN_RANGES = {
  maxQueue: [1, 5000],
  maxTrackMinutes: [1, 1440],
  maxPlaylistTracks: [1, 1000],
  maxPlaylists: [1, 1000],
  maxPlaylistSize: [1, 5000],
  idleLeaveSeconds: [60, 3600],
  defaultVolume: [0, 150],
} as const
