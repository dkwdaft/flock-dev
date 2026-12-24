import { RUN_RECORD_PREFIX } from '../config.js';

// A running project keeps a record in localStorage, removed when its page is
// hidden or closed. A frozen or crashed page can't remove it, so one left
// behind means the project should be opened without running it.
const HELD_KEY = `${RUN_RECORD_PREFIX}held`;
// One per page load, so a duplicated tab never shares its original's record.
const RECORD_KEY = RUN_RECORD_PREFIX + crypto.randomUUID();
const BEAT_MS = 1000;
// Long enough for a healthy window to have updated its record at least once.
const UPDATE_WAIT_MS = 2500;

let timer = null;

function beat() {
  try {
    if (document.visibilityState === 'visible') {
      localStorage.setItem(RECORD_KEY, String(Date.now()));
    }
  } catch {
    // Without storage there is no autosave to protect either.
  }
}

function removeRecord() {
  try {
    localStorage.removeItem(RECORD_KEY);
  } catch {
    // As above.
  }
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') beat();
  else removeRecord();
}

export function startRunRecord() {
  try {
    localStorage.removeItem(HELD_KEY);
  } catch {
    // As above.
  }
  beat();
  if (timer !== null) return;
  timer = setInterval(beat, BEAT_MS);
  window.addEventListener('pagehide', removeRecord);
  document.addEventListener('visibilitychange', onVisibilityChange);
}

export function stopRunRecord() {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
  window.removeEventListener('pagehide', removeRecord);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  removeRecord();
}

// Stays true for later reloads too, until a project is run.
export async function lastRunEndedBadly() {
  try {
    if (localStorage.getItem(HELD_KEY)) return true;
    const found = Object.keys(localStorage)
      .filter((key) => key.startsWith(RUN_RECORD_PREFIX))
      .map((key) => [key, localStorage.getItem(key)]);
    if (!found.length) return false;
    await new Promise((resolve) => setTimeout(resolve, UPDATE_WAIT_MS));
    const left = found.filter(([key, value]) => localStorage.getItem(key) === value);
    // Another tab opening at the same time may have dealt with the record first.
    if (!left.length) return !!localStorage.getItem(HELD_KEY);
    localStorage.setItem(HELD_KEY, '1');
    for (const [key] of left) localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
