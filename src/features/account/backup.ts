import { APP_NAME } from '@/config';

/** What someone sees when they open the file in a year. */
export const backupFile = (name: string, encrypted: string, now = new Date()) =>
  [
    `${APP_NAME} account backup`,
    `Account: ${name}`,
    `Made: ${now.toISOString().slice(0, 10)}`,
    '',
    'To get back in, open the app, choose "I already have an account", and paste the line below or open this file.',
    'You also need the password you chose. Nobody can reset it.',
    '',
    encrypted,
    '',
  ].join('\n');

export const backupFileName = (name: string) => `${APP_NAME.toLowerCase()}-backup-${name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 30) || 'account'}.txt`;

/** Finds the encrypted key anywhere in a text, so the whole file can be pasted. */
export const findBackup = (text: string): string | null => /ncryptsec1[02-9ac-hj-np-z]{60,}/i.exec(text)?.[0].toLowerCase() ?? null;

export const MIN_PASSWORD = 10;
export function passwordProblem(password: string, repeat: string): { password?: string; repeat?: string } {
  if (password.length < MIN_PASSWORD) return { password: `Use at least ${MIN_PASSWORD} characters. A few words work well.` };
  if (new Set(password).size < 5) return { password: 'That is easy to guess. Mix it up a little.' };
  if (password !== repeat) return { repeat: 'The two passwords are not the same.' };
  return {};
}

const CONSONANTS = 'bdfgklmnprstvzhj';
const VOWELS = 'aeiou';
/** Five pronounceable words such as "mofu-tira-keno-pasu-lodi": about 63 bits, easy to copy to paper. */
export function suggestPassword(): string {
  const pick = (from: string) => {
    // Rejection sampling keeps every letter equally likely.
    const limit = 256 - (256 % from.length);
    for (;;) {
      const n = crypto.getRandomValues(new Uint8Array(1))[0]!;
      if (n < limit) return from[n % from.length]!;
    }
  };
  return Array.from({ length: 5 }, () => pick(CONSONANTS) + pick(VOWELS) + pick(CONSONANTS) + pick(VOWELS)).join('-');
}
