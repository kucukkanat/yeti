/** The translator built into some browsers. It runs on the device: no text leaves it. */
interface Progress {
  addEventListener(type: 'downloadprogress', cb: (e: { loaded: number }) => void): void;
}
interface Options {
  monitor?: (m: Progress) => void;
}
interface Browser {
  Translator?: {
    availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
    create(o: Options & { sourceLanguage: string; targetLanguage: string }): Promise<{ translate(text: string): Promise<string>; destroy?(): void }>;
  };
  LanguageDetector?: { create(o?: Options): Promise<{ detect(text: string): Promise<{ detectedLanguage: string; confidence: number }[]>; destroy?(): void }> };
}
const browser = globalThis as Browser;

export const canTranslate = () => !!browser.Translator && !!browser.LanguageDetector;

const base = (tag: string) => (tag.startsWith('zh') ? tag : tag.split('-')[0]!);
export const languageName = (tag: string) => {
  try {
    return new Intl.DisplayNames(undefined, { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
};

/** Rejects with a message fit to show. The first use of a language downloads it, which must start from a tap. */
export async function translate(text: string, onprogress: (share: number) => void = () => undefined): Promise<{ text: string; from: string }> {
  const { Translator, LanguageDetector } = browser;
  if (!Translator || !LanguageDetector) throw new Error('This browser cannot translate.');
  const monitor = (m: Progress) => m.addEventListener('downloadprogress', (e) => onprogress(e.loaded));
  const detector = await LanguageDetector.create({ monitor });
  const [guess] = await detector.detect(text).finally(() => detector.destroy?.());
  if (!guess || guess.detectedLanguage === 'und') throw new Error('The language of this note is not clear.');
  const pair = { sourceLanguage: guess.detectedLanguage, targetLanguage: base(navigator.language) };
  if (base(pair.sourceLanguage) === pair.targetLanguage) throw new Error(`This is already in ${languageName(pair.targetLanguage)}.`);
  if ((await Translator.availability(pair)) === 'unavailable') throw new Error(`Your browser cannot translate from ${languageName(pair.sourceLanguage)}.`);
  const translator = await Translator.create({ ...pair, monitor });
  try {
    return { text: await translator.translate(text), from: pair.sourceLanguage };
  } finally {
    translator.destroy?.();
  }
}
