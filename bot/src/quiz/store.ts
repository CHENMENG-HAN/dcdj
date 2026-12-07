import type BetterSqlite3 from "better-sqlite3";

/** One player's part in a finished game (only games with two players or more are recorded). */
export interface QuizGameResult {
  userId: string;
  points: number;
  /** Finished first (ties all win). */
  won: boolean;
  /** Rounds the player could answer (in the game and in the voice channel). */
  rounds: number;
  correct: number;
  /** Sum of the answer times of the correct answers. */
  correctMs: number;
  bestStreak: number;
}

export interface QuizPlayerStats {
  rank: number;
  userId: string;
  games: number;
  wins: number;
  points: number;
  rounds: number;
  correct: number;
  correctMs: number;
  bestStreak: number;
}

export const QUIZ_LEADERBOARD_LIMIT = 50;
/** Songs a guild's quiz remembers having asked about (each song is kept under two keys: its url and its name). */
export const QUIZ_PLAYED_LIMIT = 200;

/** Long-term quiz results per guild and player (table from the M25a migration), and the songs already asked about. */
export class QuizStore {
  constructor(private readonly db: BetterSqlite3.Database) {}

  /** When each remembered key was last asked about (ms since epoch). */
  recentlyPlayed(guildId: string): Map<string, number> {
    const rows = this.db
      .prepare("SELECT song_key AS key, played_at AS at FROM quiz_played WHERE guild_id = ? ORDER BY played_at DESC LIMIT ?")
      .all(guildId, QUIZ_PLAYED_LIMIT * 2) as { key: string; at: number }[];
    return new Map(rows.map((r) => [r.key, r.at]));
  }

  /** Remember the keys of a song that was just asked about; only the newest ones are kept. */
  recordPlayed(guildId: string, keys: readonly string[], at: number): void {
    const upsert = this.db.prepare(
      "INSERT INTO quiz_played (guild_id, song_key, played_at) VALUES (?, ?, ?) ON CONFLICT(guild_id, song_key) DO UPDATE SET played_at = excluded.played_at",
    );
    const trim = this.db.prepare(
      `DELETE FROM quiz_played WHERE guild_id = ? AND song_key NOT IN (
         SELECT song_key FROM quiz_played WHERE guild_id = ? ORDER BY played_at DESC LIMIT ?)`,
    );
    this.db.transaction(() => {
      for (const k of keys) if (k) upsert.run(guildId, k, at);
      trim.run(guildId, guildId, QUIZ_PLAYED_LIMIT * 2);
    })();
  }

  /** Add a finished game to every player's totals, at once. */
  recordGame(guildId: string, results: readonly QuizGameResult[], at: number): void {
    const upsert = this.db.prepare(`
      INSERT INTO quiz_player_stats (guild_id, user_id, games, wins, points, rounds, correct, correct_ms, best_streak, updated_at)
      VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET
        games = games + 1,
        wins = wins + excluded.wins,
        points = points + excluded.points,
        rounds = rounds + excluded.rounds,
        correct = correct + excluded.correct,
        correct_ms = correct_ms + excluded.correct_ms,
        best_streak = MAX(best_streak, excluded.best_streak),
        updated_at = excluded.updated_at`);
    this.db.transaction(() => {
      for (const r of results) upsert.run(guildId, r.userId, r.won ? 1 : 0, r.points, r.rounds, r.correct, r.correctMs, r.bestStreak, at);
    })();
  }

  /** The guild's players by total points (standard competition ranking: 1, 1, 3). */
  leaderboard(guildId: string, limit = QUIZ_LEADERBOARD_LIMIT): QuizPlayerStats[] {
    const rows = this.db
      .prepare(
        `SELECT user_id AS userId, games, wins, points, rounds, correct, correct_ms AS correctMs, best_streak AS bestStreak
         FROM quiz_player_stats WHERE guild_id = ? ORDER BY points DESC, wins DESC, user_id LIMIT ?`,
      )
      .all(guildId, Math.max(1, Math.min(limit, QUIZ_LEADERBOARD_LIMIT))) as Omit<QuizPlayerStats, "rank">[];
    let rank = 0;
    return rows.map((r, i) => {
      if (i === 0 || r.points !== rows[i - 1]!.points) rank = i + 1;
      return { rank, ...r };
    });
  }
}
