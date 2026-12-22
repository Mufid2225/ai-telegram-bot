import { logFailure } from './diagnostics.js';

export function startPoller(name, intervalMs, task) {
  let active;
  let stopped = false;

  function tick() {
    if (stopped || active) return active;
    active = Promise.resolve().then(task)
      .catch(error => logFailure(name, error))
      .finally(() => { active = undefined; });
    return active;
  }

  const timer = setInterval(tick, intervalMs);
  void tick();
  return {
    tick,
    stop() {
      stopped = true;
      clearInterval(timer);
      return active;
    },
  };
}
