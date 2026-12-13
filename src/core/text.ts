// Pure text classification shared by the in-page collector (as source) and analyzers/tests.

/** Han, Hiragana, Katakana (incl. half-width), Hangul, CJK punctuation and full-width forms. */
export const CJK_SOURCE = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿＀-￯]`;

/**
 * Emoji glyphs: characters with default emoji presentation, or a pictograph forced to emoji
 * presentation by VS16. Text-presentation pictographs such as ©, ®, ™ and ↔ are not counted.
 */
export const EMOJI_SOURCE = String.raw`\p{Emoji_Presentation}|\p{Extended_Pictographic}️`;

/** Share of CJK characters among non-whitespace characters (0 for empty text). */
export function cjkRatio(text: string): number {
  const chars = text.replace(/\s+/g, '');
  if (!chars) return 0;
  const n = chars.match(new RegExp(CJK_SOURCE, 'gu'))?.length ?? 0;
  return Math.round((n / [...chars].length) * 1000) / 1000;
}

export function emojiCount(text: string): number {
  return text.match(new RegExp(EMOJI_SOURCE, 'gu'))?.length ?? 0;
}
