/** Parser for LRC (time-stamped lyrics) as served by LRCLIB. Pure. */

export interface LyricLine {
  /** Milliseconds from the start of the song. */
  timeMs: number;
  /** May be empty: such a line marks a pause between verses. */
  text: string;
}

const TIMESTAMP = /\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/gy;
const OFFSET = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/i;
/** Enhanced LRC marks single words with <mm:ss.xx>; the line-level time is enough here. */
const WORD_TIMESTAMP = /<\d+:\d{1,2}(?:[.:]\d{1,3})?>/g;

/** "x" is tenths, "xx" hundredths, "xxx" milliseconds. */
function fractionMs(fraction: string | undefined): number {
  if (!fraction) return 0;
  return Number(fraction.padEnd(3, "0"));
}

/**
 * Lines of an LRC text, sorted by time. A line with several time tags (`[00:10.00][00:50.00]chorus`)
 * becomes one entry per tag. Metadata tags (`[ar:]`, `[ti:]`, ...) and lines without a time tag
 * are dropped. `[offset:+500]` shifts every line earlier by that many ms (the LRC convention),
 * `[offset:-500]` later. Lines with empty text are kept.
 */
export function parseLrc(source: string): LyricLine[] {
  const lines: LyricLine[] = [];
  let offsetMs = 0;
  const raw: LyricLine[] = [];

  for (const row of source.split(/\r\n|\r|\n/)) {
    const off = OFFSET.exec(row);
    if (off) {
      offsetMs = Number(off[1]);
      continue;
    }
    // Leading tags only: a bracket later in the text is part of the lyric.
    const times: number[] = [];
    let m: RegExpExecArray | null;
    let end = 0;
    TIMESTAMP.lastIndex = row.length - row.trimStart().length; // sticky: matches must be back to back
    while ((m = TIMESTAMP.exec(row)) !== null) {
      times.push((Number(m[1]) * 60 + Number(m[2])) * 1000 + fractionMs(m[3]));
      end = TIMESTAMP.lastIndex;
    }
    if (times.length === 0) continue;
    const text = row.slice(end).replace(WORD_TIMESTAMP, "").trim();
    for (const timeMs of times) raw.push({ timeMs, text });
  }

  for (const l of raw) lines.push({ timeMs: Math.max(0, l.timeMs - offsetMs), text: l.text });
  // Array.prototype.sort is stable, so lines sharing a time keep their file order.
  return lines.sort((a, b) => a.timeMs - b.timeMs);
}
