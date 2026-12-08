const { TimeoutError } = require('./errors');

async function withTimeout(fn, timeoutMs, label = 'Task execution') {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return fn(new AbortController().signal);
  }

  const controller = new AbortController();
  let timer = null;

  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = new TimeoutError(
          `${label} exceeded timeout of ${timeoutMs}ms`,
          { timeoutMs }
        );
        controller.abort(timeoutErr);
        reject(timeoutErr);
      }, timeoutMs);

      Promise.resolve()
        .then(() => fn(controller.signal))
        .then(resolve, reject);
    });
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function calculateBackoffDelay(attempt, baseDelayMs = 2000, maxDelayMs = 60000) {
  const safeAttempt = Math.max(1, Number(attempt) || 1);
  const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** (safeAttempt - 1));
  const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(exponential * 0.2)));
  return Math.min(maxDelayMs, exponential + jitter);
}

module.exports = {
  withTimeout,
  calculateBackoffDelay,
};
