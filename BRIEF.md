# Candlelight — Build Brief

## What this is
A single-page focus timer where a candle burns down. Personal project; no external services, frameworks, or build step.

## Stack
- Vanilla HTML/CSS/JS ES modules. No frameworks, no build step, no external assets.
- `package.json` with `"type": "module"` so `node --check` and `node --test` work.
- Canvas 2D for the candle and flame.
- CSS for the room, glow, vignette, grain.
- WebAudio for generated sound (no audio files).
- localStorage for session history.
- Static; runs from any static file server. `file://` is not supported because of ES modules.

## Core loop
- **Idle**: full-height candle, small idle flame; duration presets 15 / 25 / 45 / 60 minutes, plus a custom minutes input.
- **Start**: timer runs; candle height decreases linearly; flame grows and flickers; room darkens.
- **Pause**: timer stops; flame freezes (small idle flicker allowed); resume continues from the remaining time.
- **Give up**: flame blows out with smoke; session recorded as `abandoned`; a stub is added to history.
- **Complete**: flame extinguishes and the candle is left as a short wax stub; warm chime; session recorded as `completed`.
- After `completed` or `abandoned`, show “Light another” to return to idle.

## Visual direction
- Dark room, warm amber palette, soft vignette and subtle grain.
- Palette: background `#080605` → `#120d09`; wax `#e8d8b8`; flame core `#fff4c2`, mid `#ffb347`, outer `#ff6b1a`; text `#f5e6c8`; muted `#a89478`.
- Candle: wax body with drips, wick, layered flame (core / outer / glow), light pool on the surface.
- Typography: elegant serif for the time display (Georgia / `Times New Roman` fallback); small clean sans for controls.
- Layout: centered stage; brand at top; time display above the candle; controls below; history strip at the bottom.
- Motion: layered sine/noise flicker; smoke particles on extinguish.
- Responsive: usable at 360px wide and on desktop; controls remain reachable.

## Files
- `index.html`
- `styles.css`
- `src/state.js` — pure timer/state logic, injected clock, no DOM
- `src/candle.js` — Canvas rendering (candle, flame, smoke, glow)
- `src/audio.js` — WebAudio (ambient, puff, chime)
- `src/storage.js` — localStorage history + mute
- `src/app.js` — DOM wiring, state transitions, render loop
- `tests/state.test.mjs` — `node:test` tests for `src/state.js`
- `package.json` — `"type": "module"`, test script
- `README.md` — how to run

## State machine
```
idle -> running -> paused -> running
running -> completed
running | paused -> abandoned
completed | abandoned -> idle   (new session)
```
- **Timer formula**: `remainingMs = clamp(durationMs - (now - startedAt - pausedTotalMs), 0, durationMs)`. `pausedTotalMs` is accumulated only when resuming (or computed from the current pause start), never subtracted twice.
- Use an injected clock: `createTimer({ durationSec, clock })` where `clock()` returns monotonic milliseconds. No direct `performance.now()` inside `state.js`.
- Expose a small contract:
  - `createTimer({ durationSec, clock })`
  - `timer.start()`, `timer.pause()`, `timer.resume()`, `timer.abandon()`, `timer.tick()`
  - `timer.status` (`idle|running|paused|completed|abandoned`)
  - `timer.remainingSec`
  - `timer.focusedSec` (active elapsed, excludes paused time)
  - `timer.tick()` returns an event: `null`, `{ type: 'completed' }`, or `{ type: 'tick' }`
- Double start, double pause, and transitions after end are no-ops.
- On reload, an in-progress session is discarded; no draft persistence in MVP.
- Session history shape: `{ id, startedAt, endedAt, durationSec, focusedSec, status }`; `durationSec` is the **planned** duration, `focusedSec` is actual focused time.

## Timer display
- The time text is **real DOM text**, not drawn on canvas; it updates at most once per second.
- Do not put the ticking time in `aria-live`; only completion/give-up messages use `aria-live="polite"`.
- `canvas` is `aria-hidden="true"`.
- Give-up confirmation is an in-page dialog (not native `confirm()`), with focus moved into it and returned to the trigger on close.

## Persistence
- Keys: `candlelight.sessions.v1`, `candlelight.muted.v1`.
- History item shape as above; cap at 50 entries; render the most recent 12 as candle stubs in a holder.
- Write history only on transition events (complete/abandon), never per frame.
- Corrupt or missing storage must not crash the app; fall back to an empty list.

## Audio
- One lazily-created `AudioContext` on the first user gesture; reuse it.
- Ambient: low filtered noise loop, very quiet. Start on `start`, stop on `pause`/`complete`/`abandon`.
- Puff: short noise burst with a lowpass sweep on give-up.
- Chime: soft sine partials on completion.
- If muted, never create/start audio; mute toggle persists in `candlelight.muted.v1`.
- Stop and disconnect nodes on end; expose `destroy()` for cleanup.

## Canvas
- Size the backing store to `clientWidth * devicePixelRatio` and `clientHeight * devicePixelRatio`; scale the 2D context accordingly.
- Redraw on `ResizeObserver` and on visibility change.
- Run `requestAnimationFrame` only while `running` (or paused with a slow idle flicker); stop the loop when idle/completed/abandoned.
- `prefers-reduced-motion: reduce`: static flame, no smoke/grain animation, transitions ≤ 100 ms. Re-read `matchMedia` on change, not only at load.

## Accessibility
- Real `<button>` elements with clear labels.
- Keyboard: Space toggles start/pause, Esc opens the give-up dialog, R resets after a session ends.
  - **Space** is ignored while focus is in a `button`, a link, a text field, or the open dialog (so native button activation and typing keep working), and repeated keydowns from holding Space are ignored so it cannot flip start/pause repeatedly.
  - **Esc** and **R** still work when a button has focus (e.g. after clicking Start
    or “Light another”); they are ignored only while the dialog is open, while focus
    is in an `input`/`textarea`/`select`/`contenteditable` field, or while Ctrl, Alt,
    Meta, or Shift is held. A held Esc fires once: its auto-repeat is ignored, so
    the dialog cannot be reopened by the same key hold (the browser's native cancel
    may still close an already-open dialog).
  - Typing in the custom-minutes field is never intercepted.
- Visible focus rings; timer text readable; dialog traps focus and returns it.

## Verification
- `node --check` on each `.js` file (with `package.json` type module).
- `node --test tests/state.test.mjs` passes, including:
  - pause 300 s → remaining unchanged;
  - resume after pause → only active time counts;
  - deadline crossed while backgrounded → exactly one `completed`;
  - double start/pause are no-ops.
- `python -m http.server 8080`, open `http://localhost:8080`; no console errors.
- Manual: start → pause → resume → complete; start → give up; reload → history persists; 360px viewport.
