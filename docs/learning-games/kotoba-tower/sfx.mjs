// Oscillator type, start offset, duration, start pitch, end pitch, and volume.
const CUES = new Map([
  ["attack", [
    ["triangle", 0, 0.16, 670, 250, 0.40],
    ["square", 0.035, 0.08, 175, 90, 0.11],
  ]],
  ["warning", [
    ["triangle", 0, 0.13, 155, 190, 0.24],
    ["triangle", 0.10, 0.20, 145, 235, 0.30],
  ]],
  ["hurt", [
    ["sawtooth", 0, 0.20, 160, 65, 0.22],
    ["triangle", 0.02, 0.24, 125, 57, 0.34],
  ]],
  ["victory", [
    ["triangle", 0, 0.13, 523.25, 523.25, 0.34],
    ["triangle", 0.115, 0.13, 659.25, 659.25, 0.34],
    ["triangle", 0.23, 0.13, 783.99, 783.99, 0.34],
    ["triangle", 0.35, 0.36, 1046.50, 1046.50, 0.34],
    ["sine", 0.36, 0.31, 523.25, 523.25, 0.22],
  ]],
  ["defeat", [
    ["triangle", 0, 0.18, 329.63, 329.63, 0.31],
    ["triangle", 0.17, 0.17, 261.63, 261.63, 0.28],
    ["triangle", 0.33, 0.34, 196.00, 174.61, 0.25],
  ]],
  ["reward", [
    ["triangle", 0, 0.12, 784, 880, 0.24],
    ["sine", 0.065, 0.16, 1108.73, 1108.73, 0.30],
    ["triangle", 0.14, 0.30, 1318.51, 1318.51, 0.26],
  ]],
]);

export function createSfx() {
  let context;
  let master;
  let enabled = false;
  const active = new Set();

  function stop() {
    for (const oscillator of active) oscillator.stop();
    active.clear();
  }

  async function setEnabled(nextEnabled) {
    enabled = nextEnabled;
    if (!enabled) {
      stop();
      if (context?.state === "running") await context.suspend().catch(() => {});
      return false;
    }

    try {
      const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!AudioContext) return false;
      if (!context) {
        context = new AudioContext();
        master = context.createGain();
        master.gain.value = 0.19;
        master.connect(context.destination);
      }
      await context.resume();
      return enabled && context.state === "running";
    } catch {
      // Sound enhancement must not prevent play on browsers that block audio.
      return false;
    }
  }

  function play(name) {
    const cue = CUES.get(name);
    if (!enabled || context?.state !== "running" || !cue) return false;
    if (active.size + cue.length > 24) stop();

    const base = context.currentTime + 0.008;
    for (const [type, offset, length, from, to, volume] of cue) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      const start = base + offset;
      const end = start + length;
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(from, start);
      if (from !== to) oscillator.frequency.exponentialRampToValueAtTime(to, end);
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(volume, start + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.001, end);
      oscillator.connect(envelope);
      envelope.connect(master);
      active.add(oscillator);
      oscillator.onended = () => {
        active.delete(oscillator);
        oscillator.disconnect();
        envelope.disconnect();
      };
      oscillator.start(start);
      oscillator.stop(end);
    }
    return true;
  }

  return { setEnabled, play, stop };
}
