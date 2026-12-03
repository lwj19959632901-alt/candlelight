import { createTimer, TIMER_STATUS } from './state.js';
import { createCandleScene } from './candle.js';
import { createAudio } from './audio.js';
import {
  loadSessions,
  addSession,
  loadMuted,
  saveMuted,
} from './storage.js';

const $ = (id) => document.getElementById(id);

const els = {
  time: $('time'),
  phase: $('phase'),
  status: $('status'),
  canvas: $('candle'),
  primary: $('primary'),
  giveUp: $('give-up'),
  another: $('another'),
  customInput: $('custom-minutes'),
  customSet: $('custom-set'),
  mute: $('mute'),
  historyStubs: $('history-stubs'),
  historySummary: $('history-summary'),
  historySr: $('history-sr'),
  dialog: $('give-up-dialog'),
  dialogText: $('give-up-text'),
  dialogCancel: $('dialog-cancel'),
  dialogConfirm: $('dialog-confirm'),
};

const presetButtons = Array.from(document.querySelectorAll('.preset'));

const PHASES = {
  idle: 'Ready when you are',
  running: 'Burning',
  paused: 'Held still',
  completed: 'Candle spent',
  abandoned: 'Blown out',
};

const MAX_CUSTOM_MINUTES = 240;
const MAX_HISTORY_STUBS = 12;

// performance.now() is monotonic but page-relative; add an epoch origin so the
// timestamps stored in history are real dates while differences stay stable.
const clock = (() => {
  const origin =
    Number.isFinite(performance.timeOrigin) && performance.timeOrigin > 0
      ? performance.timeOrigin
      : Date.now() - performance.now();
  return () => origin + performance.now();
})();

let muted = loadMuted();
let sessions = loadSessions();
let selectedMinutes = 25;
let selectionMode = 'preset';
let endHandled = false;
let pollId = 0;
let giveUpReturnFocus = null;

function makeTimer(minutes) {
  return createTimer({ durationSec: minutes * 60, clock });
}

let timer = makeTimer(selectedMinutes);

const scene = createCandleScene(els.canvas, {
  getProgress: () => {
    const totalMs = timer.durationSec * 1000;
    if (!totalMs) return 0;
    return 1 - timer.remainingMs / totalMs;
  },
});

const audio = createAudio({ muted });

/* ---------- formatting ---------- */

function formatClock(totalSeconds) {
  const seconds = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(rest)}`
    : `${pad(minutes)}:${pad(rest)}`;
}

function formatDurationShort(totalSeconds) {
  const seconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  }
  if (minutes > 0) {
    return rest > 0 ? `${minutes} min ${rest} s` : `${minutes} min`;
  }
  return `${rest} s`;
}

function formatDate(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'unknown date';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function makeId() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
  } catch {
    // Fall through to a simple id.
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/* ---------- view ---------- */

function setDocumentState(state) {
  document.body.dataset.state = state;
}

function setPhase(state) {
  els.phase.textContent = PHASES[state] || PHASES.idle;
}

function updateTimerDisplay(force = false) {
  const text = formatClock(timer.remainingSec);
  if (force || els.time.textContent !== text) {
    els.time.textContent = text;
  }
}

function updateSelectionUI() {
  const idle = timer.status === TIMER_STATUS.IDLE;

  for (const button of presetButtons) {
    const minutes = Number(button.dataset.minutes);
    const pressed = selectionMode === 'preset' && minutes === selectedMinutes;
    button.setAttribute('aria-pressed', String(pressed));
    button.disabled = !idle;
  }

  els.customInput.disabled = !idle;
  els.customSet.disabled = !idle;
}

function updateControls() {
  const state = timer.status;
  const active = state === TIMER_STATUS.RUNNING || state === TIMER_STATUS.PAUSED;
  const ended =
    state === TIMER_STATUS.COMPLETED || state === TIMER_STATUS.ABANDONED;

  els.primary.hidden = ended;
  els.primary.disabled = ended;
  els.primary.textContent =
    state === TIMER_STATUS.RUNNING
      ? 'Pause'
      : state === TIMER_STATUS.PAUSED
        ? 'Resume'
        : 'Light the candle';

  els.giveUp.hidden = !active;
  els.giveUp.disabled = !active;
  els.another.hidden = !ended;

  updateSelectionUI();
}

function updateMuteButton() {
  els.mute.setAttribute('aria-pressed', String(!muted));
  els.mute.title = muted ? 'Unmute sound' : 'Mute sound';
  const soundState = els.mute.querySelector('.sound-state');
  if (soundState) soundState.textContent = muted ? 'off' : 'on';
}

function renderHistory() {
  const recent = sessions.slice(0, MAX_HISTORY_STUBS);
  els.historyStubs.replaceChildren();

  for (const session of recent) {
    const item = document.createElement('li');
    item.className = `stub stub--${session.status}`;
    const plannedMinutes = Math.max(1, Math.round(session.durationSec / 60));
    const stubHeight = Math.min(54, 18 + Math.min(plannedMinutes, 120) * 0.3);
    item.style.setProperty('--stub-h', `${stubHeight.toFixed(1)}px`);
    item.title = `${
      session.status === 'completed' ? 'Completed' : 'Given up'
    } · ${plannedMinutes} min planned · ${formatDurationShort(
      session.focusedSec,
    )} focused · ${formatDate(session.endedAt)}`;

    const wick = document.createElement('span');
    wick.className = 'stub-wick';
    const wax = document.createElement('span');
    wax.className = 'stub-wax';
    item.append(wick, wax);
    els.historyStubs.append(item);
  }

  els.historySr.replaceChildren();
  for (const session of recent) {
    const item = document.createElement('li');
    item.textContent = `${
      session.status === 'completed' ? 'Completed' : 'Given up'
    } session: ${formatDurationShort(session.durationSec)} planned, ${formatDurationShort(
      session.focusedSec,
    )} focused, ${formatDate(session.endedAt)}.`;
    els.historySr.append(item);
  }

  if (sessions.length === 0) {
    els.historySummary.textContent = 'No sessions yet — the holder is waiting.';
    return;
  }

  const totalFocused = sessions.reduce((sum, session) => sum + session.focusedSec, 0);
  const countLabel = sessions.length === 1 ? '1 session' : `${sessions.length} sessions`;
  els.historySummary.textContent = `${countLabel} · ${formatDurationShort(
    totalFocused,
  )} focused`;
}

/* ---------- session transitions ---------- */

function startPolling() {
  stopPolling();
  pollId = window.setInterval(poll, 200);
}

function stopPolling() {
  if (pollId) {
    window.clearInterval(pollId);
    pollId = 0;
  }
}

function poll() {
  if (timer.status !== TIMER_STATUS.RUNNING) return;
  const event = timer.tick();
  if (event && event.type === 'completed') {
    handleComplete();
    return;
  }
  updateTimerDisplay();
}

function recordSession(status) {
  const endedAt = Math.round(timer.endedAt ?? clock());
  const session = {
    id: makeId(),
    startedAt: Math.round(timer.startedAt ?? endedAt),
    endedAt,
    durationSec: timer.durationSec,
    focusedSec: timer.focusedSec,
    status,
  };
  sessions = addSession(session);
  renderHistory();
}

function startSession() {
  if (timer.status !== TIMER_STATUS.IDLE) return;
  if (!timer.start()) return;

  endHandled = false;
  els.status.textContent = '';
  scene.setState('running');
  audio.startAmbient();
  setDocumentState('running');
  setPhase('running');
  updateControls();
  startPolling();
  updateTimerDisplay(true);
}

function pauseSession() {
  if (!timer.pause()) return;

  stopPolling();
  audio.stopAmbient();
  scene.setState('paused');
  setDocumentState('paused');
  setPhase('paused');
  updateControls();
  updateTimerDisplay(true);
}

function resumeSession() {
  if (!timer.resume()) return;

  scene.setState('running');
  audio.startAmbient();
  setDocumentState('running');
  setPhase('running');
  updateControls();
  startPolling();
  updateTimerDisplay(true);
}

function handlePrimary() {
  switch (timer.status) {
    case TIMER_STATUS.IDLE:
      startSession();
      break;
    case TIMER_STATUS.RUNNING:
      pauseSession();
      break;
    case TIMER_STATUS.PAUSED:
      resumeSession();
      break;
    default:
      break;
  }
}

function handleComplete() {
  if (!timer || endHandled || timer.status !== TIMER_STATUS.COMPLETED) return;
  endHandled = true;

  stopPolling();
  audio.stopAmbient(0.35);
  audio.chime();

  scene.setState('completed');
  scene.extinguish();

  recordSession('completed');
  setDocumentState('completed');
  setPhase('completed');
  els.status.textContent = `The candle is spent — ${formatDurationShort(
    timer.focusedSec,
  )} kept.`;
  updateControls();
  updateTimerDisplay(true);

  if (els.dialog.open) {
    els.dialog.close();
  } else {
    els.another.focus({ preventScroll: true });
  }
}

function handleAbandon() {
  if (!timer || endHandled) return;
  if (!timer.abandon()) return;
  endHandled = true;

  stopPolling();
  audio.stopAmbient(0.2);
  audio.puff();

  scene.setState('abandoned');
  scene.extinguish();

  const focusedSec = timer.focusedSec;
  recordSession('abandoned');
  setDocumentState('abandoned');
  setPhase('abandoned');
  els.status.textContent =
    focusedSec > 0
      ? `Blown out after ${formatDurationShort(
          focusedSec,
        )}. The stub is in the holder.`
      : 'Blown out before it began. The stub is in the holder.';
  updateControls();
  updateTimerDisplay(true);
}

function resetToIdle() {
  if (
    timer.status !== TIMER_STATUS.COMPLETED &&
    timer.status !== TIMER_STATUS.ABANDONED
  ) {
    return;
  }

  timer = makeTimer(selectedMinutes);
  endHandled = false;
  scene.setState('idle');
  scene.refresh();
  setDocumentState('idle');
  setPhase('idle');
  els.status.textContent = '';
  updateTimerDisplay(true);
  updateControls();
  els.primary.focus({ preventScroll: true });
}

function selectMinutes(minutes, mode) {
  if (timer.status !== TIMER_STATUS.IDLE) return;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_CUSTOM_MINUTES) {
    return;
  }

  selectedMinutes = minutes;
  selectionMode = mode;
  timer = makeTimer(minutes);
  endHandled = false;
  scene.setState('idle');
  scene.refresh();
  updateTimerDisplay(true);
  updateSelectionUI();
}

/* ---------- give-up dialog ---------- */

function openGiveUpDialog(returnFocus = null) {
  if (
    timer.status !== TIMER_STATUS.RUNNING &&
    timer.status !== TIMER_STATUS.PAUSED
  ) {
    return;
  }

  const activeElement = document.activeElement;
  giveUpReturnFocus =
    returnFocus instanceof HTMLElement && document.contains(returnFocus)
      ? returnFocus
      : activeElement instanceof HTMLElement &&
          activeElement !== document.body &&
          document.contains(activeElement)
        ? activeElement
        : els.giveUp;

  const focusedSec = timer.focusedSec;
  els.dialogText.textContent =
    focusedSec > 0
      ? `You have kept ${formatDurationShort(
          focusedSec,
        )} of focus. Leaving now records this session as given up and adds a stub to the holder.`
      : 'The flame is barely lit. Leaving now records this session as given up and adds a stub to the holder.';

  document.body.classList.add('dialog-open');
  els.dialog.showModal();
  els.dialogCancel.focus();
}

function closeGiveUpDialog() {
  if (els.dialog.open) els.dialog.close();
}

function trapDialogFocus(event) {
  if (event.key !== 'Tab') return;

  const focusable = Array.from(
    els.dialog.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.disabled);
  if (focusable.length === 0) return;

  const first = focusable[0];
  const last = focusable[focusable.length - 1];

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/* ---------- events ---------- */

presetButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const minutes = Number(button.dataset.minutes);
    if (!Number.isInteger(minutes)) return;
    els.customInput.value = '';
    els.customInput.setCustomValidity('');
    selectMinutes(minutes, 'preset');
  });
});

function applyCustomMinutes() {
  if (timer.status !== TIMER_STATUS.IDLE) return;

  const raw = els.customInput.value.trim();
  const minutes = Number(raw);

  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_CUSTOM_MINUTES) {
    els.customInput.setCustomValidity(
      `Enter whole minutes from 1 to ${MAX_CUSTOM_MINUTES}.`,
    );
    els.customInput.reportValidity();
    return;
  }

  els.customInput.setCustomValidity('');
  els.customInput.value = String(minutes);
  selectMinutes(minutes, 'custom');
}

els.customSet.addEventListener('click', applyCustomMinutes);

els.customInput.addEventListener('input', () => {
  els.customInput.setCustomValidity('');
});

els.customInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    applyCustomMinutes();
  }
});

els.primary.addEventListener('click', handlePrimary);

els.giveUp.addEventListener('click', () => {
  openGiveUpDialog();
});

els.another.addEventListener('click', resetToIdle);

els.mute.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  saveMuted(muted);
  updateMuteButton();
  if (!muted && timer.status === TIMER_STATUS.RUNNING) {
    audio.startAmbient();
  }
});

els.dialogCancel.addEventListener('click', () => {
  closeGiveUpDialog();
});

els.dialogConfirm.addEventListener('click', () => {
  closeGiveUpDialog();
  handleAbandon();
});

els.dialog.addEventListener('keydown', trapDialogFocus);

els.dialog.addEventListener('click', (event) => {
  if (event.target !== els.dialog) return;
  const rect = els.dialog.getBoundingClientRect();
  const inside =
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom;
  if (!inside) {
    closeGiveUpDialog();
  }
});

els.dialog.addEventListener('close', () => {
  document.body.classList.remove('dialog-open');

  // Chrome's native dialog focus restoration can land after the close event,
  // so restore focus on the next frame and decide the target then (by then a
  // confirm-driven abandon has also settled into its final state).
  const returnTarget = giveUpReturnFocus;
  giveUpReturnFocus = null;

  const restoreFocus = () => {
    if (els.dialog.open) return;
    const state = timer.status;
    if (state === TIMER_STATUS.COMPLETED || state === TIMER_STATUS.ABANDONED) {
      if (!els.another.hidden) {
        els.another.focus({ preventScroll: true });
      }
      return;
    }
    if (
      returnTarget &&
      document.contains(returnTarget) &&
      !returnTarget.hidden
    ) {
      returnTarget.focus({ preventScroll: true });
    }
  };

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(restoreFocus);
  } else {
    queueMicrotask(restoreFocus);
  }
});

const TEXT_ENTRY_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

function isTextEntryTarget(target) {
  return (
    target instanceof Element && target.closest(TEXT_ENTRY_SELECTOR) !== null
  );
}

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented) return;
  // Every shortcut below is unmodified; Ctrl/Alt/Meta/Shift combinations are
  // left to the browser and to focused controls.
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (els.dialog.open) return;

  const target = event.target;
  const textEntry = isTextEntryTarget(target);

  if (event.key === ' ' || event.code === 'Space') {
    // Ignore auto-repeat so holding Space cannot flip start/pause repeatedly.
    if (event.repeat) return;
    if (textEntry) return;
    // Let a focused button or link keep its native Space activation.
    if (target instanceof Element && target.closest('button, a') !== null) {
      return;
    }
    if (
      timer.status === TIMER_STATUS.IDLE ||
      timer.status === TIMER_STATUS.RUNNING ||
      timer.status === TIMER_STATUS.PAUSED
    ) {
      event.preventDefault();
      handlePrimary();
    }
    return;
  }

  // Esc and R work even when a button has focus; only text fields and modifier
  // combinations opt out of them.
  if (event.key === 'Escape') {
    // Ignore auto-repeat so holding Esc cannot close the dialog and reopen it
    // in the same key hold.
    if (event.repeat) return;
    if (textEntry) return;
    if (
      timer.status === TIMER_STATUS.RUNNING ||
      timer.status === TIMER_STATUS.PAUSED
    ) {
      event.preventDefault();
      openGiveUpDialog(els.giveUp);
    }
    return;
  }

  if (event.key === 'r' || event.key === 'R') {
    if (textEntry) return;
    if (
      timer.status === TIMER_STATUS.COMPLETED ||
      timer.status === TIMER_STATUS.ABANDONED
    ) {
      event.preventDefault();
      resetToIdle();
    }
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (timer.status === TIMER_STATUS.RUNNING) {
    poll();
  } else {
    scene.refresh();
  }
});

/* ---------- boot ---------- */

setPhase('idle');
updateMuteButton();
updateTimerDisplay(true);
updateControls();
renderHistory();
scene.setState('idle');
