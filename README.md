# Candlelight

A quiet focus timer where a candle burns down while you work. Vanilla HTML, CSS
and JavaScript ES modules. No frameworks, no build step, no external assets or
fonts.

## Run it

ES modules do not run from `file://`, so serve the folder over HTTP:

```sh
cd candlelight
python -m http.server 8080
```

Then open <http://localhost:8080>.

Any static file server works (`npx serve`, `php -S localhost:8080`, etc.). There
is nothing to compile.

## Test it

```sh
node --test tests/state.test.mjs
# or
npm test
```

Syntax-check every JavaScript file:

```sh
npm run check
```

## How it works

- **Idle**: full candle, small flame. Choose 15 / 25 / 45 / 60 minutes or type a
  custom length (1–240 whole minutes).
- **Start**: the candle burns down linearly, the flame grows and flickers, the
  room darkens, and a very quiet filtered-noise ambience starts.
- **Pause / resume**: remaining time is frozen and resumed exactly; only active
  time counts as focus.
- **Give up**: an in-page confirmation dialog, then the flame blows out with
  smoke and the session is stored as `abandoned`.
- **Complete**: the flame goes out and the candle is left as a short wax stub,
  a soft chime plays, and the session is stored as `completed`.
- **Light another** (or pressing <kbd>R</kbd>) returns to idle for a new session.

Keyboard: <kbd>Space</kbd> starts or pauses (auto-repeat from holding the key
is ignored), <kbd>Esc</kbd> opens the give-up dialog (its auto-repeat is
ignored too), <kbd>R</kbd> relights after a session ends. <kbd>Space</kbd> is
ignored while a button, link, or text field has focus so native activation and
typing keep working. <kbd>Esc</kbd> and <kbd>R</kbd> still work when a button
has focus; they are ignored only in text-entry fields (`input` / `textarea` /
`select` / `contenteditable`), with Ctrl, Alt, Meta, or Shift held, or while
the dialog is open.

## Structure

| File | Purpose |
| --- | --- |
| `index.html` | Semantic page shell, real DOM timer text, dialog |
| `styles.css` | Dark warm room, glow, vignette, grain, responsive layout |
| `src/state.js` | Pure timer state machine with an injected clock |
| `src/candle.js` | Canvas 2D candle, wax, layered flame, glow, smoke |
| `src/audio.js` | Lazily-created WebAudio ambient / puff / chime |
| `src/storage.js` | localStorage history and mute persistence |
| `src/app.js` | DOM wiring, transitions, polling and render lifecycle |
| `tests/state.test.mjs` | `node:test` coverage for the timer contract |

### Timer contract

```js
const timer = createTimer({ durationSec: 1500, clock: () => performance.now() });

timer.start();       // idle -> running
timer.pause();       // running -> paused
timer.resume();      // paused -> running
timer.abandon();     // running | paused -> abandoned
timer.tick();        // null | { type: 'tick' } | { type: 'completed' }
timer.status;        // idle | running | paused | completed | abandoned
timer.remainingSec;  // whole seconds, ceil, clamped to [0, durationSec]
timer.focusedSec;    // whole seconds of active time, excludes pauses
timer.startedAt;     // clock reading at start (epoch ms in the app)
timer.endedAt;       // clock reading at completion / abandonment
```

The formula is:

```text
remainingMs = clamp(durationMs - (now - startedAt - pausedTotalMs), 0, durationMs)
```

`pausedTotalMs` is accumulated on resume; while paused, remaining time is
computed from the instant the pause began. Double start, double pause, and any
transition after completion or abandonment are no-ops. Reloading discards an
in-progress session on purpose — there is no draft persistence.

The app injects a clock built from `performance.timeOrigin + performance.now()`,
so stored timestamps are meaningful epoch milliseconds while remaining-time
differences stay monotonic.

## Storage

- `candlelight.sessions.v1` — newest-first array of
  `{ id, startedAt, endedAt, durationSec, focusedSec, status }`.
  `durationSec` is the planned length; `focusedSec` is the active time actually
  kept. Capped at 50 entries, with the newest 12 drawn as stubs in the holder.
- `candlelight.muted.v1` — `"true"` or `"false"`.

History is written only on complete / abandon transitions. Corrupt or missing
storage falls back to an empty history; storage failures never break a session.

## Visual and accessibility notes

- The canvas is `aria-hidden="true"`; the timer is real, selectable DOM text and
  updates at most once per second. Only completion / give-up messages use
  `aria-live="polite"`.
- The give-up confirmation is a native `<dialog>` shown modally, with focus moved
  in, trapped, and returned to the trigger. There is no `confirm()` call.
- Buttons are real `<button>` elements, focus rings are visible, and the layout
  stays usable at 360 px wide.
- `prefers-reduced-motion: reduce` gives a static flame, no smoke or grain
  animation, and transitions of 90 ms. The media query is observed for changes,
  not just read once.
- The canvas backing store follows `clientWidth/Height * devicePixelRatio`,
  redraws on `ResizeObserver`, window resize and visibility changes, and the
  animation loop stops when idle or after the extinguish smoke settles.
- On very short windows the history holder can sit below the fold; the timer
  controls stay visible.
