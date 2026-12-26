import type { Media } from '../nostr/content.ts';

type Opener = (media: Media[], index: number, from: HTMLElement | null) => void;
let opener: Opener | undefined;
/** The media feature registers its viewer here, so notes can open pictures without knowing about it. */
export const setMediaOpener = (f: Opener) => {
  opener = f;
};
export const openMedia: Opener = (...a) => opener?.(...a);
