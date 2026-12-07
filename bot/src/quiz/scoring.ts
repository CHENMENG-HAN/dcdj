/** Scoring of one answer (docs/features/quiz.md, "計時與計分"). Pure. */

/** Points for a correct answer given within the full-score window. */
export const MAX_POINTS = 1000;
/** Points for a correct answer given right at the deadline. */
export const MIN_POINTS = 500;
/**
 * Answers this soon after the round started get full points: it absorbs the different Discord
 * voice latencies of the players, so the one who heard it later is not punished for it.
 */
export const FULL_SCORE_MS = 1_500;
/** Bonus per correct answer in a row before this one. */
export const STREAK_STEP = 0.1;
/** The streak bonus stops growing here. */
export const MAX_STREAK_BONUS = 0.5;
/** Penalty for missing a Double Down round. */
export const DOUBLE_DOWN_PENALTY = 500;
/** Bonus awarded to the round's DJ when some (but not all) players guess correctly. */
export const DJ_BONUS_POINTS = 500;

export type QuizPowerup = "double" | "eliminate" | "shield" | "peek";

export interface AnswerInput {
  correct: boolean;
  /** From the round start to when the server got the answer. */
  answerMs: number;
  /** How long the round accepts answers. */
  windowMs: number;
  /** Correct answers in a row before this round. */
  streak: number;
  /** Active power-up used by this player on this round, if any. */
  powerup?: QuizPowerup | null;
}

export interface AnswerScore {
  /** Signed score delta for this round (may be negative for Double Down). */
  points: number;
  /** The streak after this round. */
  streak: number;
}

/** Base points for a correct answer: full in the first FULL_SCORE_MS, then linear down to MIN_POINTS at the deadline. */
export function speedPoints(answerMs: number, windowMs: number): number {
  const span = windowMs - FULL_SCORE_MS;
  if (answerMs <= FULL_SCORE_MS || span <= 0) return MAX_POINTS;
  const late = Math.min(1, (answerMs - FULL_SCORE_MS) / span);
  return Math.round(MAX_POINTS - (MAX_POINTS - MIN_POINTS) * late);
}

/** Multiplier from the correct answers in a row before this one. */
export function streakMultiplier(streak: number): number {
  return 1 + Math.min(MAX_STREAK_BONUS, Math.max(0, streak) * STREAK_STEP);
}

/** Points and the new streak for one answer, incorporating power-ups. */
export function scoreAnswer(a: AnswerInput): AnswerScore {
  const shield = a.powerup === "shield";
  if (!a.correct) {
    const penalty = a.powerup === "double" ? -DOUBLE_DOWN_PENALTY : 0;
    return { points: penalty, streak: shield ? a.streak : 0 };
  }
  let mult = streakMultiplier(a.streak);
  if (a.powerup === "double") mult *= 2;
  else if (a.powerup === "eliminate") mult *= 0.5;
  return { points: Math.round(speedPoints(a.answerMs, a.windowMs) * mult), streak: a.streak + 1 };
}
