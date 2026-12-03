/**
 * localStorage persistence for Candlelight.
 *
 * All reads are defensive: a missing, unavailable, or corrupt store falls back
 * to an empty history / unmuted state instead of throwing. Writes are only
 * attempted at session transitions (complete / abandon) and on mute changes.
 */

export const SESSIONS_KEY = 'candlelight.sessions.v1';
export const MUTED_KEY = 'candlelight.muted.v1';
export const MAX_SESSIONS = 50;

function getBrowserStorage() {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage || null;
  } catch {
    // Access can throw in privacy modes / sandboxed frames.
    return null;
  }
}

function resolveStorage(storage) {
  return storage === undefined ? getBrowserStorage() : storage;
}

function safeString(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function sanitizeSession(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const status = raw.status === 'completed' || raw.status === 'abandoned' ? raw.status : null;
  if (!status) return null;

  const durationSec = Number(raw.durationSec);
  const focusedSec = Number(raw.focusedSec);
  const endedAt = Number(raw.endedAt);
  const startedAt = Number(raw.startedAt);

  if (!Number.isFinite(durationSec) || durationSec <= 0) return null;
  if (!Number.isFinite(focusedSec) || focusedSec < 0) return null;
  if (!Number.isFinite(endedAt) || endedAt <= 0) return null;

  const safeStartedAt = Number.isFinite(startedAt) && startedAt > 0 ? startedAt : endedAt;
  const id =
    safeString(raw.id) ||
    `session-${Math.round(endedAt)}-${Math.round(focusedSec)}`;

  return {
    id,
    startedAt: safeStartedAt,
    endedAt,
    durationSec,
    focusedSec: Math.min(focusedSec, durationSec),
    status,
  };
}

/**
 * Load the session history, newest first. Never throws.
 *
 * @param {Storage | null} [storage] Optional injectable storage (defaults to localStorage).
 * @returns {Array<{id: string, startedAt: number, endedAt: number, durationSec: number, focusedSec: number, status: string}>}
 */
export function loadSessions(storage) {
  const store = resolveStorage(storage);
  if (!store) return [];

  let raw;
  try {
    raw = store.getItem(SESSIONS_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const sessions = [];
  for (const item of parsed) {
    const session = sanitizeSession(item);
    if (session) sessions.push(session);
    if (sessions.length >= MAX_SESSIONS) break;
  }
  return sessions;
}

/**
 * Persist one finished session (prepended, newest first, capped at 50).
 * Invalid input is ignored. Returns the in-memory list either way.
 *
 * @param {object} session
 * @param {Storage | null} [storage]
 * @returns {Array<object>}
 */
export function addSession(session, storage) {
  const store = resolveStorage(storage);
  const current = loadSessions(store);
  const clean = sanitizeSession(session);
  if (!clean) return current;

  const next = [clean, ...current.filter((item) => item.id !== clean.id)].slice(0, MAX_SESSIONS);

  if (store) {
    try {
      store.setItem(SESSIONS_KEY, JSON.stringify(next));
    } catch {
      // Quota / privacy failures must not break the session.
    }
  }
  return next;
}

/**
 * @param {Storage | null} [storage]
 * @returns {boolean}
 */
export function loadMuted(storage) {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    const raw = store.getItem(MUTED_KEY);
    return raw === 'true' || raw === '1';
  } catch {
    return false;
  }
}

/**
 * @param {boolean} muted
 * @param {Storage | null} [storage]
 */
export function saveMuted(muted, storage) {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(MUTED_KEY, muted ? 'true' : 'false');
  } catch {
    // Ignore storage failures.
  }
}
