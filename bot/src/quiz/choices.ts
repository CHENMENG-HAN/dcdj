/** The four choices of a round (docs/features/quiz.md, "干擾選項"). Pure apart from the injected randomness. */
import { artistKey, type QuizName, titleKey } from "./names.js";

export const CHOICE_COUNT = 4;

export interface Choice {
  title: string;
  artist: string;
  thumbnailUrl?: string;
}

export interface RoundChoices {
  choices: Choice[];
  /** Index of the answer in `choices`. */
  correct: number;
}

export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export type ChoiceKind = "song" | "artist";

/**
 * The answer and three distractors in random order, or null when not enough distractors exist.
 * For "song" rounds, distractors are confident names only, never the answer's song name, and preferably:
 * from the game's own source before the backup pool, in the answer's writing system, by other
 * artists than the answer's and each other's.
 * For "artist" rounds, all four choices have distinct artists and display only the artist name
 * (no song title or cover art, so neither leaks the song).
 * Names in `shown` (song name keys, or artist keys for "artist" rounds: distractors earlier rounds
 * already showed) are only used when nothing else fits, so a game does not keep offering the same few.
 */
export function pickChoices(
  answer: QuizName,
  pool: readonly QuizName[],
  backup: readonly QuizName[],
  random: () => number,
  kind: ChoiceKind = "song",
  shown: ReadonlySet<string> = new Set(),
): RoundChoices | null {
  const wanted = CHOICE_COUNT - 1;
  const picked: QuizName[] = [];
  const titles = new Set([titleKey(answer)]);
  const artists = new Set([artistKey(answer)]);
  const shownKey = kind === "artist" ? artistKey : titleKey;
  const byScript = [
    ...[pool, backup].map((from) => from.filter((c) => c.script === answer.script)),
    ...[pool, backup].map((from) => from.filter((c) => c.script !== answer.script)),
  ].map((tier) => shuffled(tier, random));
  // Names not shown yet in every tier first; the shown ones only fill what is still missing.
  const fresh = (c: QuizName) => !shown.has(shownKey(c));
  const tiers = [...byScript.map((tier) => tier.filter(fresh)), ...byScript.map((tier) => tier.filter((c) => !fresh(c)))];

  if (kind === "artist") {
    if (!artistKey(answer)) return null;
    for (const tier of tiers) {
      for (const c of tier) {
        if (picked.length === wanted) break;
        const ak = artistKey(c);
        if (!c.confident || !ak || artists.has(ak)) continue;
        picked.push(c);
        artists.add(ak);
      }
    }
    if (picked.length < wanted) return null;
    const correct = Math.floor(random() * CHOICE_COUNT);
    const toChoice = ({ artist }: QuizName): Choice => ({ title: artist, artist: "" });
    const choices = picked.map(toChoice);
    choices.splice(correct, 0, toChoice(answer));
    return { choices, correct };
  }

  const usable = (c: QuizName) => c.confident && !titles.has(titleKey(c));
  for (const distinctArtists of [true, false]) {
    for (const tier of tiers) {
      for (const c of tier) {
        if (picked.length === wanted) break;
        if (!usable(c) || (distinctArtists && artists.has(artistKey(c)))) continue;
        picked.push(c);
        titles.add(titleKey(c));
        artists.add(artistKey(c));
      }
    }
  }
  if (picked.length < wanted) return null;

  const correct = Math.floor(random() * CHOICE_COUNT);
  const toChoice = ({ title, artist, thumbnailUrl }: QuizName): Choice => (thumbnailUrl ? { title, artist, thumbnailUrl } : { title, artist });
  const choices = picked.map(toChoice);
  choices.splice(correct, 0, toChoice(answer));
  return { choices, correct };
}
