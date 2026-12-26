/** An account key as 24 words, and what people type when they read them from paper. */
export const COUNTS = [12, 15, 18, 21, 24];

/** Only the words: lists come with numbers, commas and line breaks. */
export const splitWords = (text: string) => text.toLowerCase().normalize('NFKD').match(/[a-z]+/g) ?? [];

/** Looks like words from paper rather than a key, a link or a password. */
export const looksLikeWords = (text: string) => /^[\sa-z\d.,;:()]+$/i.test(text) && splitWords(text).length >= 3 && splitWords(text).every((w) => w.length >= 3 && w.length <= 8);

/** What is wrong with them, as far as that can be told without the key. */
export function wordProblem(words: string[], list: string[]): string | null {
  const known = new Set(list);
  const i = words.findIndex((w) => !known.has(w));
  if (i >= 0) return `Word ${i + 1}, “${words[i]}”, is not on the list. Look at the paper again.`;
  if (!COUNTS.includes(words.length)) return `That is ${words.length} ${words.length === 1 ? 'word' : 'words'}. There should be 24, or 12 from some other apps.`;
  return null;
}

/** For the word being typed. The first four letters are enough to tell any two apart. */
export function completions(text: string, list: string[]): string[] {
  const start = /[a-z]+$/i.exec(text)?.[0].toLowerCase() ?? '';
  if (start.length < 2 || list.includes(start)) return [];
  return list.filter((w) => w.startsWith(start)).slice(0, 4);
}

/** Three places to ask about, in order, each with the right word among others from the same paper. */
export function quiz(words: string[], random = Math.random): { at: number; options: string[] }[] {
  const shuffle = <T,>(a: T[]) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  };
  return shuffle(words.map((_, i) => i))
    .slice(0, 3)
    .sort((a, b) => a - b)
    .map((at) => ({ at, options: shuffle([words[at]!, ...shuffle([...new Set(words)].filter((w) => w !== words[at])).slice(0, 5)]) }));
}
