import type { ReactNode } from 'react';
import { createStore } from '../lib/store.ts';
import type { MascotPose } from './Mascot.tsx';
import { calm } from './motion/spring.ts';

export type SceneId = 'plane' | 'crash' | 'power' | 'eat' | 'mute' | 'carpet' | 'night' | 'post';
export interface Scene {
  id: SceneId;
  /** Whom it is about; their name is the first line. */
  who?: string;
  /** Next to him, never from him. */
  words?: string;
  /** Where a tap leads. Without it a tap only sends him away. */
  to?: string;
}
export interface Playing extends Scene {
  n: number;
  /** The code that plays it, fetched with the first scene. */
  Stage: (p: { scene: Playing; onDone(): void }) => ReactNode;
}
/** Who is in a scene. */
export const CAST: Record<SceneId, readonly MascotPose[]> = { plane: ['plane'], crash: ['crash'], power: ['power'], eat: ['eat'], mute: ['push', 'topple'], carpet: ['carpet'], night: ['night'], post: ['post'] };
export const stage = createStore<Playing | null>(null);
let n = 0;
let asked = 0;

/** At most one of them at a time: anybody already standing somewhere in sight counts. */
const someoneHere = () =>
  [...document.querySelectorAll('[data-yeti]')].some((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.6));
  });

/**
 * A short appearance at the bottom of the app, over whatever is there. Nothing waits for it, and it does not come at
 * all when it cannot: someone is already there, motion is calm, the clip is not to be had. Scenes with words are news,
 * and come anyway. For a mute, whoever is asleep on the screen steps aside, see the stylesheet. True when it was shown.
 */
export async function play(scene: Scene): Promise<boolean> {
  const news = !!(scene.words || scene.who);
  const free = () => !document.hidden && !stage.get() && (news || (!calm() && (scene.id === 'mute' || !someoneHere())));
  if (!free()) return false;
  const mine = ++asked;
  try {
    const m = await import('./Stage.tsx');
    const there = await m.ready(CAST[scene.id]);
    if (mine !== asked || (!there && !news) || !free()) return false;
    stage.set({ ...scene, n: ++n, Stage: m.Stage });
    return true;
  } catch {
    return false;
  }
}
export const clearStage = () => stage.set(null);
