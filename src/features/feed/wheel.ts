/** How far a wheel or trackpad has to travel before the next card comes. One notch of any mouse is enough. */
const THRESHOLD = 40;
/** A pause this long ends a gesture. */
const QUIET = 110;
/** Someone who keeps turning gets another card this often. */
const REPEAT = 420;

/**
 * Turns wheel events into single steps. A trackpad keeps sending ever smaller events after the fingers have left;
 * those belong to the step already taken.
 */
export class WheelSteps {
  private sum = 0;
  private last = 0;
  private size = 0;
  private stepped = -Infinity;
  private spent = false;

  /** Returns 1, -1 or 0 for one event. `at` is in ms. */
  add(delta: number, at: number): -1 | 0 | 1 {
    const size = Math.abs(delta);
    if (at - this.last > QUIET || Math.sign(delta) === -Math.sign(this.sum)) {
      this.sum = 0;
      this.spent = false;
    }
    // Not fading: a notched wheel that is still being turned, or a new push.
    else if (this.spent && at - this.stepped > REPEAT && size >= this.size && size > 30) {
      this.sum = 0;
      this.spent = false;
    }
    this.last = at;
    this.size = size;
    this.sum += delta;
    if (this.spent || Math.abs(this.sum) < THRESHOLD) return 0;
    this.spent = true;
    this.stepped = at;
    return this.sum > 0 ? 1 : -1;
  }
}
