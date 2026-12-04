// Oscillator type, start offset, duration, start pitch, end pitch, and volume.
const CUES = new Map([
  ["correct", [
    ["sine", 0, 0.16, 1046.5, 1046.5, 0.52, 0.065],
    ["sine", 0.14, 0.36, 783.99, 783.99, 0.54, 0.12],
    ["sine", 0.14, 0.10, 1567.98, 1567.98, 0.10],
  ]],
  ["wrong", [
    ["buzzer", 0, 0.15, 235, 235, 0.48, 0.12],
    ["buzzer", 0.22, 0.24, 235, 235, 0.48, 0.20],
  ]],
  ["step", [
    ["triangle", 0, 0.105, 510, 245, 0.52],
    ["triangle", 0.007, 0.054, 1230, 650, 0.26],
  ]],
  ["swing", [
    ["noise", 0, 0.09, 850, 3100, 0.78, 0.075],
  ]],
  ["attack", [
    ["noise", 0, 0.15, 3900, 850, 0.96, 0.043],
    ["triangle", 0.003, 0.072, 2370, 1560, 0.29],
    ["sine", 0.008, 0.10, 3220, 2480, 0.15],
  ]],
  ["warning", [
    ["triangle", 0, 0.14, 390, 540, 0.48, 0.065],
    ["noise", 0.12, 0.18, 680, 1650, 0.68, 0.13],
  ]],
  ["hurt", [
    ["noise", 0, 0.14, 1950, 700, 0.86, 0.055],
    ["triangle", 0.008, 0.22, 560, 245, 0.62, 0.065],
    ["sine", 0.055, 0.20, 260, 145, 0.32, 0.08],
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

export function createSfx(musicElement) {
  let context;
  let master;
  let buzzer;
  let noiseBuffer;
  let music;
  let releaseAt = 0;
  const musicLevel = 0.36;
  let enabled = false;
  const active = new Set();

  function stop() {
    for (const source of active) source.stop();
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
        // A few odd harmonics carry the buzzer on small speakers without a sharp high end.
        buzzer = context.createPeriodicWave(new Float32Array(8),
          Float32Array.of(0, 1, 0, 0.56, 0, 0.24, 0, 0.10));
        master = context.createGain();
        master.gain.value = 0.60;
        master.connect(context.destination);
        music = context.createGain();
        music.gain.value = musicLevel;
        music.connect(context.destination);
        context.createMediaElementSource(musicElement).connect(music);
      }
      await context.resume();
      return enabled && context.state === "running";
    } catch {
      // Sound enhancement must not prevent play on browsers that block audio.
      return false;
    }
  }

  function play(name, delay = 0) {
    const cue = CUES.get(name);
    if (!enabled || context?.state !== "running" || !cue) return false;
    if (active.size + cue.length > 24) stop();

    const now = context.currentTime;
    const base = now + 0.008 + delay;
    // Keep the backing track low across overlapping cues, then ease it back in.
    releaseAt = Math.max(releaseAt, base + Math.max(...cue.map(([, offset, length]) => offset + length)));
    music.gain.cancelScheduledValues(now);
    music.gain.setTargetAtTime(0.10, now, 0.004);
    music.gain.setTargetAtTime(musicLevel, releaseAt, 0.09);
    for (const [type, offset, length, from, to, volume, hold] of cue) {
      const start = base + offset;
      const end = start + length;
      const envelope = context.createGain();
      let source;
      let filter;
      if (type === "noise") {
        if (!noiseBuffer) {
          noiseBuffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.2), context.sampleRate);
          const samples = noiseBuffer.getChannelData(0);
          const bytes = crypto.getRandomValues(new Uint8Array(samples.length));
          for (let i = 0; i < samples.length; i++) samples[i] = bytes[i] / 127.5 - 1;
        }
        source = context.createBufferSource();
        source.buffer = noiseBuffer;
        filter = context.createBiquadFilter();
        filter.type = "bandpass";
        filter.Q.value = 0.85;
        filter.frequency.setValueAtTime(from, start);
        filter.frequency.exponentialRampToValueAtTime(to, end);
        source.connect(filter);
        filter.connect(envelope);
      } else {
        source = context.createOscillator();
        if (type === "buzzer") source.setPeriodicWave(buzzer);
        else source.type = type;
        source.frequency.setValueAtTime(from, start);
        if (from !== to) source.frequency.exponentialRampToValueAtTime(to, end);
        source.connect(envelope);
      }
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(volume, start + (type === "noise" ? 0.003 : 0.012));
      if (hold) envelope.gain.setValueAtTime(volume, start + hold);
      envelope.gain.exponentialRampToValueAtTime(0.001, end);
      envelope.connect(master);
      active.add(source);
      source.onended = () => {
        active.delete(source);
        source.disconnect();
        filter?.disconnect();
        envelope.disconnect();
      };
      source.start(start);
      source.stop(end);
    }
    return true;
  }

  return { setEnabled, play, stop };
}
