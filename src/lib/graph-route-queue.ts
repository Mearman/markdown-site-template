/* The router's priority queue, a binary heap over typed arrays. */

/** What `pop` returns from an empty queue: no state, the router's own sentinel for none. */
export const EMPTY = -1;
/* Two estimates closer than this are equal, so floating-point noise in a sum of lengths never decides an order. */
const TIE = 1e-9;
/* The queue's starting capacity in entries; it doubles when full. */
const QUEUE_START = 1024;

/** The search queue of the router (graph-route.ts): states keyed by (estimate, turning, state) in that order, so ties always break the same way, held in typed arrays so a push allocates nothing. A state may be queued more than once; the search skips one it has already settled. The cost of a popped state is read from the search's scratch arrays, which hold the best cost offered for it: an entry for a state outranks every older entry for it, since a state is queued again only at a strictly lower (score, turning) and its heuristic does not change. */
export class StateQueue {
  private estimates = new Float64Array(QUEUE_START);

  private turnings = new Int32Array(QUEUE_START);

  private states = new Int32Array(QUEUE_START);

  private count = 0;

  get size(): number {
    return this.count;
  }

  /* Empties the queue, keeping its arrays for the next search. */
  clear(): void {
    this.count = 0;
  }

  /* The least estimate currently in the queue, or Infinity when empty. */
  peekEstimate(): number {
    return this.count === 0 ? Number.POSITIVE_INFINITY : (this.estimates[0] ?? Number.POSITIVE_INFINITY);
  }

  push(estimate: number, turning: number, state: number): void {
    if (this.count === this.states.length) {
      this.grow();
    }
    const { estimates, states, turnings } = this;
    let at = this.count;
    this.count = at + 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      const parentEstimate = estimates[parent] ?? 0;
      if (Math.abs(estimate - parentEstimate) > TIE) {
        if (estimate >= parentEstimate) {
          break;
        }
      } else {
        const parentTurning = turnings[parent] ?? 0;
        if (turning > parentTurning || (turning === parentTurning && state >= (states[parent] ?? 0))) {
          break;
        }
      }
      estimates[at] = parentEstimate;
      turnings[at] = turnings[parent] ?? 0;
      states[at] = states[parent] ?? 0;
      at = parent;
    }
    estimates[at] = estimate;
    turnings[at] = turning;
    states[at] = state;
  }

  /* Takes the first state off the queue; `EMPTY` when it is empty. */
  pop(): number {
    if (this.count === 0) {
      return EMPTY;
    }
    const { estimates, states, turnings } = this;
    const top = states[0] ?? EMPTY;
    const size = this.count - 1;
    this.count = size;
    if (size === 0) {
      return top;
    }
    const lastEstimate = estimates[size] ?? 0;
    const lastTurning = turnings[size] ?? 0;
    const lastState = states[size] ?? 0;
    let at = 0;
    for (;;) {
      const left = 2 * at + 1;
      if (left >= size) {
        break;
      }
      const right = left + 1;
      const leftEstimate = estimates[left] ?? 0;
      const leftDiff = leftEstimate - lastEstimate;
      const leftTurning = turnings[left] ?? 0;
      const leftBeatsHole = Math.abs(leftDiff) > TIE ? leftDiff < 0 : leftTurning !== lastTurning ? leftTurning < lastTurning : (states[left] ?? 0) < lastState;
      let best = at;
      if (leftBeatsHole) {
        best = right < size && this.precedes(right, left) ? right : left;
      } else if (right < size) {
        const rightEstimate = estimates[right] ?? 0;
        const rightDiff = rightEstimate - lastEstimate;
        const rightTurning = turnings[right] ?? 0;
        if (Math.abs(rightDiff) > TIE ? rightDiff < 0 : rightTurning !== lastTurning ? rightTurning < lastTurning : (states[right] ?? 0) < lastState) {
          best = right;
        }
      }
      if (best === at) {
        break;
      }
      estimates[at] = estimates[best] ?? 0;
      turnings[at] = turnings[best] ?? 0;
      states[at] = states[best] ?? 0;
      at = best;
    }
    estimates[at] = lastEstimate;
    turnings[at] = lastTurning;
    states[at] = lastState;

    return top;
  }

  /* Whether the entry in slot `a` comes before the entry in slot `b`. */
  private precedes(a: number, b: number): boolean {
    const { estimates, states, turnings } = this;
    const estimateA = estimates[a] ?? 0;
    const estimateB = estimates[b] ?? 0;
    if (Math.abs(estimateA - estimateB) > TIE) {
      return estimateA < estimateB;
    }
    const turningA = turnings[a] ?? 0;
    const turningB = turnings[b] ?? 0;
    if (turningA !== turningB) {
      return turningA < turningB;
    }

    return (states[a] ?? 0) < (states[b] ?? 0);
  }

  private grow(): void {
    const size = 2 * this.states.length;
    const estimates = new Float64Array(size);
    const turnings = new Int32Array(size);
    const states = new Int32Array(size);
    estimates.set(this.estimates);
    turnings.set(this.turnings);
    states.set(this.states);
    this.estimates = estimates;
    this.turnings = turnings;
    this.states = states;
  }
}
