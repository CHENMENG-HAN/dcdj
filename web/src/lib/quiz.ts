import type { QuizState } from '@/types.ts'

/** A quiz game owns the player from its first round to its results. */
export const quizOwnsPlayer = (quiz: QuizState | null): boolean => quiz !== null && quiz.phase !== 'lobby' && quiz.phase !== 'results'
