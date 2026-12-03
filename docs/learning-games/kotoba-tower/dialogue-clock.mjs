export function createAnswerClock(now = () => performance.now()) {
  const pauses = new Set();
  let accumulated = 0;
  let segmentStart = null;
  let running = false;

  function endSegment() {
    if (segmentStart === null) return;
    accumulated += Math.max(0, now() - segmentStart);
    segmentStart = null;
  }

  return {
    reset() {
      accumulated = 0;
      running = true;
      segmentStart = pauses.size === 0 ? now() : null;
    },
    setPaused(reason, paused) {
      if (paused) pauses.add(reason);
      else pauses.delete(reason);

      if (!running || pauses.size) endSegment();
      else if (segmentStart === null) segmentStart = now();
    },
    elapsed() {
      return accumulated + (segmentStart === null ? 0 : Math.max(0, now() - segmentStart));
    },
    finish() {
      endSegment();
      running = false;
      return accumulated;
    },
  };
}
