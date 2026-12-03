import test from 'node:test';
import assert from 'node:assert/strict';

import { createTimer, TIMER_STATUS } from '../src/state.js';

function createClock(start = 0) {
  let now = start;
  return {
    now: () => now,
    advance(ms) {
      now += ms;
      return now;
    },
  };
}

test('pause holds the remaining time steady for 300 seconds', () => {
  const clock = createClock();
  const timer = createTimer({ durationSec: 600, clock: clock.now });

  timer.start();
  clock.advance(90_000);
  assert.equal(timer.remainingSec, 510);
  assert.equal(timer.focusedSec, 90);

  assert.equal(timer.pause(), true);
  const remainingWhenPaused = timer.remainingSec;

  clock.advance(300_000);
  assert.equal(timer.status, TIMER_STATUS.PAUSED);
  assert.equal(timer.remainingSec, remainingWhenPaused);
  assert.equal(timer.remainingSec, 510);
  assert.equal(timer.focusedSec, 90);
});

test('resume after a pause counts only active time', () => {
  const clock = createClock(1_000);
  const timer = createTimer({ durationSec: 300, clock: clock.now });

  timer.start();
  clock.advance(60_000);
  timer.pause();
  clock.advance(120_000);
  timer.resume();
  clock.advance(30_000);

  assert.equal(timer.status, TIMER_STATUS.RUNNING);
  assert.equal(timer.focusedSec, 90);
  assert.equal(timer.remainingSec, 210);
});

test('crossing the deadline while backgrounded completes exactly once', () => {
  const clock = createClock();
  const timer = createTimer({ durationSec: 60, clock: clock.now });

  timer.start();
  clock.advance(10_000);
  assert.deepEqual(timer.tick(), { type: 'tick' });

  // The tab is backgrounded; the next tick arrives far past the deadline.
  clock.advance(120_000);
  assert.deepEqual(timer.tick(), { type: 'completed' });
  assert.deepEqual(timer.tick(), null);
  assert.deepEqual(timer.tick(), null);

  assert.equal(timer.status, TIMER_STATUS.COMPLETED);
  assert.equal(timer.remainingSec, 0);
  assert.equal(timer.focusedSec, 60);
  assert.equal(timer.endedAt, 60_000);
});

test('double start and double pause are no-ops', () => {
  const clock = createClock();
  const timer = createTimer({ durationSec: 120, clock: clock.now });

  assert.equal(timer.start(), true);
  const startedAt = timer.startedAt;

  clock.advance(5_000);
  assert.equal(timer.start(), false);
  assert.equal(timer.startedAt, startedAt);

  assert.equal(timer.pause(), true);
  const remainingWhenPaused = timer.remainingSec;

  clock.advance(10_000);
  assert.equal(timer.pause(), false);
  assert.equal(timer.status, TIMER_STATUS.PAUSED);
  assert.equal(timer.remainingSec, remainingWhenPaused);
  assert.equal(timer.focusedSec, 5);

  assert.equal(timer.resume(), true);
  assert.equal(timer.resume(), false);
  clock.advance(5_000);

  assert.equal(timer.status, TIMER_STATUS.RUNNING);
  assert.equal(timer.focusedSec, 10);
  assert.equal(timer.remainingSec, 110);
});

test('multiple pauses accumulate without double-subtracting', () => {
  const clock = createClock();
  const timer = createTimer({ durationSec: 300, clock: clock.now });

  timer.start(); // 0
  clock.advance(10_000); // 10s active
  timer.pause(); // 10s
  clock.advance(5_000); // paused
  timer.resume(); // pausedTotal 5s, clock 15
  clock.advance(20_000); // 30s active
  timer.pause(); // clock 35
  clock.advance(7_000); // paused
  timer.resume(); // pausedTotal 12s, clock 42
  clock.advance(3_000); // 33s active, clock 45

  assert.equal(timer.focusedSec, 33);
  assert.equal(timer.remainingSec, 267);
  assert.equal(timer.status, TIMER_STATUS.RUNNING);
});

test('abandon from paused freezes focused time and excludes the pause', () => {
  const clock = createClock(5_000);
  const timer = createTimer({ durationSec: 300, clock: clock.now });

  timer.start(); // 5000
  clock.advance(100_000);
  timer.pause(); // 105000
  clock.advance(50_000);

  assert.equal(timer.abandon(), true);
  assert.equal(timer.status, TIMER_STATUS.ABANDONED);
  assert.equal(timer.focusedSec, 100);
  assert.equal(timer.remainingSec, 200);
  assert.equal(timer.endedAt, 155_000);
});

test('tick is null while idle, paused, or ended', () => {
  const clock = createClock();
  const timer = createTimer({ durationSec: 30, clock: clock.now });

  assert.equal(timer.tick(), null);
  timer.start();
  clock.advance(1_000);
  timer.pause();
  assert.equal(timer.tick(), null);
  assert.equal(timer.remainingSec, 29);

  timer.resume();
  clock.advance(30_000);
  assert.deepEqual(timer.tick(), { type: 'completed' });
  assert.equal(timer.tick(), null);
});

test('transitions after the end are no-ops', () => {
  const clock = createClock();
  const timer = createTimer({ durationSec: 10, clock: clock.now });

  timer.start();
  clock.advance(10_000);
  assert.deepEqual(timer.tick(), { type: 'completed' });

  assert.equal(timer.start(), false);
  assert.equal(timer.pause(), false);
  assert.equal(timer.resume(), false);
  assert.equal(timer.abandon(), false);
  assert.equal(timer.tick(), null);
  assert.equal(timer.status, TIMER_STATUS.COMPLETED);
  assert.equal(timer.focusedSec, 10);
});

test('invalid durations and clocks are rejected', () => {
  assert.throws(
    () => createTimer({ durationSec: 0, clock: () => 0 }),
    RangeError,
  );
  assert.throws(
    () => createTimer({ durationSec: -5, clock: () => 0 }),
    RangeError,
  );
  assert.throws(
    () => createTimer({ durationSec: Number.NaN, clock: () => 0 }),
    RangeError,
  );
  assert.throws(() => createTimer({ durationSec: 10 }), TypeError);
  assert.throws(
    () => createTimer({ durationSec: 10, clock: 'now' }),
    TypeError,
  );
});
