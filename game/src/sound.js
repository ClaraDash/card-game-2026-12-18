// WebAudio synth SFX — no assets, no network. Day sounds are bright, night sounds are low.
let ctx = null, muted = false;
export function setMuted(m) { muted = m; }
export function isMuted() { return muted; }
function ac() {
  if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
function tone(freq, dur = 0.12, type = 'sine', gain = 0.12, slide = 0, delay = 0) {
  if (muted) return;
  const c = ac(); if (!c) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
}
export const sfx = {
  play: () => { tone(520, 0.09, 'triangle', 0.1, 240); },
  hit: () => { tone(160, 0.16, 'sawtooth', 0.1, -90); tone(90, 0.2, 'square', 0.06, -40, 0.02); },
  heal: () => { tone(523, 0.14, 'sine', 0.09); tone(784, 0.18, 'sine', 0.09, 0, 0.09); },
  shield: () => { tone(330, 0.14, 'triangle', 0.1, 110); },
  draw: () => { tone(700, 0.07, 'triangle', 0.07, 300); },
  flip: () => { tone(880, 0.22, 'sine', 0.1, -520); tone(440, 0.22, 'sine', 0.08, 520, 0.05); },
  turn: () => { tone(392, 0.1, 'triangle', 0.08); tone(587, 0.12, 'triangle', 0.08, 0, 0.08); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.11, 0, i * 0.13)),
  lose: () => [392, 330, 262, 196].forEach((f, i) => tone(f, 0.26, 'sine', 0.11, 0, i * 0.16)),
  click: () => tone(660, 0.05, 'triangle', 0.06),
  deny: () => tone(180, 0.12, 'square', 0.06, -60),
};
