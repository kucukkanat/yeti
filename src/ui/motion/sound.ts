/** Soft interface sounds, made on the spot. Off unless someone turns them on; this file is only loaded then. */
let ctx: AudioContext | undefined;

function ready(): AudioContext {
  if (!ctx) {
    // Next to whatever is playing already, and silent when the phone is.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'ambient';
    ctx = new AudioContext({ latencyHint: 'interactive' });
    document.addEventListener('visibilitychange', () => void (document.hidden ? ctx?.suspend() : ctx?.resume())?.catch(() => undefined));
  }
  // Phones only let sound start from a touch.
  if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
  return ctx;
}
function note(from: number, to: number, at: number, length: number, volume: number) {
  const c = ready();
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + length * 0.6);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(volume, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + length + 0.02);
}
export function play(kind: 'tick' | 'success') {
  if (kind === 'tick') return note(1150, 760, 0, 0.045, 0.05);
  note(523, 540, 0, 0.13, 0.055);
  note(784, 800, 0.075, 0.2, 0.05);
}
