import { describe, expect, it } from "vitest";
import { Database } from "../database.js";
import { QUIZ_PLAYED_LIMIT, type QuizGameResult } from "./store.js";

const result = (userId: string, over: Partial<QuizGameResult> = {}): QuizGameResult => ({
  userId,
  points: 1000,
  won: false,
  rounds: 10,
  correct: 5,
  correctMs: 20_000,
  bestStreak: 2,
  ...over,
});

describe("QuizStore", () => {
  it("adds games up per guild and player, keeping the best streak", () => {
    const db = new Database(":memory:");
    db.quiz.recordGame("g1", [result("a", { points: 3000, won: true, bestStreak: 4 }), result("b")], 1);
    db.quiz.recordGame("g1", [result("a", { points: 500, bestStreak: 1, correct: 2, correctMs: 5_000 }), result("b", { won: true, points: 4000 })], 2);
    db.quiz.recordGame("g2", [result("a", { points: 99_999 }), result("c")], 3);

    const board = db.quiz.leaderboard("g1");
    expect(board).toEqual([
      { rank: 1, userId: "b", games: 2, wins: 1, points: 5000, rounds: 20, correct: 10, correctMs: 40_000, bestStreak: 2 },
      { rank: 2, userId: "a", games: 2, wins: 1, points: 3500, rounds: 20, correct: 7, correctMs: 25_000, bestStreak: 4 },
    ]);
    db.close();
  });

  it("ranks ties together and limits the list", () => {
    const db = new Database(":memory:");
    db.quiz.recordGame("g1", [result("a"), result("b"), result("c", { points: 10 })], 1);
    expect(db.quiz.leaderboard("g1").map((r) => [r.userId, r.rank])).toEqual([
      ["a", 1],
      ["b", 1],
      ["c", 3],
    ]);
    expect(db.quiz.leaderboard("g1", 1)).toHaveLength(1);
    expect(db.quiz.leaderboard("nobody")).toEqual([]);
    db.close();
  });

  it("remembers the newest songs asked about per guild", () => {
    const db = new Database(":memory:");
    db.quiz.recordPlayed("g1", ["url:a", "song:a"], 1);
    db.quiz.recordPlayed("g2", ["url:b"], 2);
    db.quiz.recordPlayed("g1", ["url:a", ""], 5);
    expect(db.quiz.recentlyPlayed("g1")).toEqual(new Map([["url:a", 5], ["song:a", 1]]));
    for (let i = 0; i < QUIZ_PLAYED_LIMIT * 2; i++) db.quiz.recordPlayed("g1", [`url:n${i}`], 10 + i);
    const recent = db.quiz.recentlyPlayed("g1");
    expect(recent.size).toBe(QUIZ_PLAYED_LIMIT * 2);
    expect(recent.has("url:a")).toBe(false);
    expect(db.quiz.recentlyPlayed("g2")).toEqual(new Map([["url:b", 2]]));
    db.close();
  });
});
