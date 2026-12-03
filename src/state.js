/**
 * Pure timer state machine for Candlelight.
 *
 * There is no DOM access and no direct clock access in this module: callers
 * inject a monotonic millisecond clock. This keeps the core deterministic and
 * easy to test.
 */

export const TIMER_STATUS = Object.freeze({
  IDLE: 'idle',
  RUNNING: 'running',
  PAUSED: 'paused',
  COMPLETED: 'completed',
  ABANDONED: 'abandoned',
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Create a timer.
 *
 * @param {object} options
 * @param {number} options.durationSec Planned session length in seconds.
 * @param {() => number} options.clock Returns monotonic milliseconds.
 * @returns {{
 *   status: string,
 *   durationSec: number,
 *   remainingMs: number,
 *   remainingSec: number,
 *   focusedSec: number,
 *   startedAt: number | null,
 *   endedAt: number | null,
 *   start: () => boolean,
 *   pause: () => boolean,
 *   resume: () => boolean,
 *   abandon: () => boolean,
 *   tick: () => null | { type: 'tick' } | { type: 'completed' },
 * }}
 */
export function createTimer({ durationSec, clock } = {}) {
  if (!isFiniteNumber(durationSec) || durationSec <= 0) {
    throw new RangeError('createTimer: durationSec must be a positive finite number.');
  }
  if (typeof clock !== 'function') {
    throw new TypeError('createTimer: clock must be a function that returns milliseconds.');
  }

  const durationMs = durationSec * 1000;

  let status = TIMER_STATUS.IDLE;
  let startedAt = null;
  let endedAt = null;
  let pauseStartedAt = null;
  let pausedTotalMs = 0;
  let abandonedElapsedMs = 0;

  /**
   * Focused (active) milliseconds at a given clock reading.
   *
   * While paused we freeze at the instant the pause began. The pause that is
   * currently in progress is intentionally NOT included in pausedTotalMs yet,
   * so it can never be subtracted twice.
   */
  function elapsedAt(now) {
    if (startedAt === null) return 0;

    switch (status) {
      case TIMER_STATUS.PAUSED:
        return Math.max(0, pauseStartedAt - startedAt - pausedTotalMs);
      case TIMER_STATUS.COMPLETED:
        return durationMs;
      case TIMER_STATUS.ABANDONED:
        return abandonedElapsedMs;
      case TIMER_STATUS.RUNNING:
        return Math.max(0, now - startedAt - pausedTotalMs);
      case TIMER_STATUS.IDLE:
      default:
        return 0;
    }
  }

  // remainingMs = clamp(durationMs - (now - startedAt - pausedTotalMs), 0, durationMs)
  function remainingMsAt(now) {
    if (status === TIMER_STATUS.IDLE) return durationMs;
    return clamp(durationMs - elapsedAt(now), 0, durationMs);
  }

  return {
    get status() {
      return status;
    },

    get durationSec() {
      return durationSec;
    },

    get remainingMs() {
      return remainingMsAt(clock());
    },

    get remainingSec() {
      return Math.ceil(remainingMsAt(clock()) / 1000);
    },

    get focusedSec() {
      return Math.min(durationSec, Math.floor(elapsedAt(clock()) / 1000));
    },

    /** Clock reading captured when the session started, or null before start. */
    get startedAt() {
      return startedAt;
    },

    /** Clock reading captured when the session ended, or null until then. */
    get endedAt() {
      return endedAt;
    },

    start() {
      if (status !== TIMER_STATUS.IDLE) return false;
      startedAt = clock();
      endedAt = null;
      pauseStartedAt = null;
      pausedTotalMs = 0;
      abandonedElapsedMs = 0;
      status = TIMER_STATUS.RUNNING;
      return true;
    },

    pause() {
      if (status !== TIMER_STATUS.RUNNING) return false;
      pauseStartedAt = clock();
      status = TIMER_STATUS.PAUSED;
      return true;
    },

    resume() {
      if (status !== TIMER_STATUS.PAUSED) return false;
      const now = clock();
      pausedTotalMs += Math.max(0, now - pauseStartedAt);
      pauseStartedAt = null;
      status = TIMER_STATUS.RUNNING;
      return true;
    },

    abandon() {
      if (status !== TIMER_STATUS.RUNNING && status !== TIMER_STATUS.PAUSED) {
        return false;
      }
      const now = clock();
      abandonedElapsedMs = clamp(elapsedAt(now), 0, durationMs);
      endedAt = now;
      pauseStartedAt = null;
      status = TIMER_STATUS.ABANDONED;
      return true;
    },

    tick() {
      if (status !== TIMER_STATUS.RUNNING) return null;
      if (remainingMsAt(clock()) <= 0) {
        // The deadline is a clock instant even if the tick arrives late (for
        // example, after the tab was backgrounded).
        endedAt = startedAt + durationMs + pausedTotalMs;
        pauseStartedAt = null;
        status = TIMER_STATUS.COMPLETED;
        return { type: 'completed' };
      }
      return { type: 'tick' };
    },
  };
}
