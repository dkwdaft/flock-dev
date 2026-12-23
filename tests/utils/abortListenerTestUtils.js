// Counts abort listeners still attached to a signal.
export function trackAbortListeners(signal) {
  const listeners = new Set();
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (type, fn, options) => {
    listeners.add(fn);
    add(type, fn, options);
  };
  signal.removeEventListener = (type, fn, options) => {
    listeners.delete(fn);
    remove(type, fn, options);
  };
  return listeners;
}

// Swaps in a fresh, tracked run signal; call restore() when done.
export function useTrackedRun(flock) {
  const previous = flock.abortController;
  const controller = new AbortController();
  flock.abortController = controller;
  return {
    controller,
    listeners: trackAbortListeners(controller.signal),
    restore() {
      flock.abortController = previous;
    },
  };
}
