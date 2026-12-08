// 語音（edge-tts 預先產生的小檔）＋ WebAudio 合成音效
let ctx = null;
const buffers = new Map();
const loading = new Map();
export const settings = { muted: false, callTiles: true };

export function initAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
}

async function load(name) {
  if (buffers.has(name)) return buffers.get(name);
  if (loading.has(name)) return loading.get(name);
  const p = fetch(`audio/${name}.mp3`).then((r) => r.arrayBuffer()).then((ab) => new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej)))
    .then((b) => { buffers.set(name, b); return b; }).catch(() => null);
  loading.set(name, p);
  return p;
}

export function preload(voices = ['f', 'm']) {
  if (!ctx) return;
  const names = [];
  for (const v of voices) {
    for (let k = 0; k < 34; k++) names.push(`t${k}_${v}`);
    for (const c of ['pon', 'kong', 'chi', 'ting', 'hu', 'zimo', 'draw', 'flower']) names.push(`${c}_${v}`);
  }
  names.forEach((n, i) => setTimeout(() => load(n), i * 15));
}

let voiceBusyUntil = 0;
export async function voice(name, gain = 1) {
  if (settings.muted || !ctx) return;
  const b = await load(name);
  if (!b) return;
  const src = ctx.createBufferSource();
  src.buffer = b;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(g).connect(ctx.destination);
  const start = Math.max(ctx.currentTime, voiceBusyUntil - 0.05);
  src.start(start);
  voiceBusyUntil = start + b.duration;
}

function tone(freq, dur, type = 'sine', vol = 0.2, when = 0) {
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol, freq) {
  const t = ctx.currentTime;
  const n = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 1.2;
  const g = ctx.createGain(); g.gain.value = vol;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t);
}
export function sfx(kind) {
  if (settings.muted || !ctx) return;
  switch (kind) {
    case 'select': tone(880, 0.06, 'triangle', 0.08); break;
    case 'discard': noise(0.09, 0.9, 2400); tone(1400, 0.05, 'square', 0.04); break;
    case 'draw': noise(0.05, 0.35, 3200); break;
    case 'meld': noise(0.08, 0.7, 1800); setTimeout(() => noise(0.08, 0.7, 2000), 90); break;
    case 'win': [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.35, 'triangle', 0.12, i * 0.09)); break;
    case 'draw-game': [392, 330, 262].forEach((f, i) => tone(f, 0.3, 'sine', 0.1, i * 0.15)); break;
    case 'tick': tone(1200, 0.04, 'square', 0.05); break;
    case 'emote': tone(988, 0.08, 'sine', 0.08); tone(1319, 0.1, 'sine', 0.06, 0.07); break;
  }
}
