'use strict';
const fs = require('fs');
const path = require('path');

const RATE = 48000, FRAME = 4;            // stereo s16le
const BLOCK = RATE / 10;                  // 100 ms
const SILENCE_RMS = 150, KEEP_BLOCKS = 5, MAX_QUIET_BLOCKS = 30;

function header(dataBytes) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + dataBytes, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * FRAME, 28); h.writeUInt16LE(FRAME, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(dataBytes, 40);
  return h;
}

/** Yields mixed Int32 blocks (sum of all tracks) of 100 ms. */
function* blocks(files) {
  const fds = files.map(f => fs.openSync(f, 'r'));
  const pos = files.map(() => 44);
  const buf = Buffer.alloc(BLOCK * FRAME);
  try {
    for (;;) {
      const mix = new Int32Array(BLOCK * 2);
      let any = false;
      fds.forEach((fd, i) => {
        const n = fs.readSync(fd, buf, 0, buf.length, pos[i]);
        if (n <= 0) return;
        any = true; pos[i] += n;
        for (let k = 0; k < (n >> 1); k++) mix[k] += buf.readInt16LE(k * 2);
      });
      if (!any) return;
      yield mix;
    }
  } finally { fds.forEach(fd => fs.closeSync(fd)); }
}

/** Mixes tracks into outFile; returns { seconds, peak }. Two passes: peak, then normalised write. */
function mixDown(files, outFile, shorten) {
  let peak = 1;
  for (const b of blocks(files)) for (const v of b) peak = Math.max(peak, Math.abs(v));
  const gain = Math.min(8, (32767 * 0.89) / peak);
  const fd = fs.openSync(outFile, 'w');
  fs.writeSync(fd, header(0));
  let bytes = 0, quiet = 0;
  try {
    for (const b of blocks(files)) {
      let sum = 0; for (const v of b) sum += v * v;
      const rms = Math.sqrt(sum / b.length);
      quiet = rms < SILENCE_RMS ? quiet + 1 : 0;
      if (shorten && quiet > MAX_QUIET_BLOCKS + KEEP_BLOCKS) continue;     // drop the middle of a long silence
      const out = Buffer.alloc(b.length * 2);
      for (let k = 0; k < b.length; k++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(b[k] * gain))), k * 2);
      fs.writeSync(fd, out); bytes += out.length;
    }
    fs.writeSync(fd, header(bytes), 0, 44, 0);
  } finally { fs.closeSync(fd); }
  return { seconds: bytes / (RATE * FRAME), peak };
}
exports.mixDown = mixDown;

exports.activate = function activate(ctx) {
  const pipe = (dir, state, pct, detail = '') => ctx.bus.emit('pipeline', { dir, stage: 'mix', state, pct, detail });
  function run(dir) {
    pipe(dir, 'running', 30, 'Mixing tracks');
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meeting.json'), 'utf8'));
      const files = meta.tracks.map(t => t.file).filter(f => fs.existsSync(f) && path.resolve(f).startsWith(path.resolve(dir)));
      if (!files.length) throw new Error('No audio tracks in this recording');
      const r = mixDown(files, path.join(dir, 'mix.wav'), !!ctx.settings.get().shortenSilence);
      pipe(dir, 'done', 100, `mix.wav, ${Math.round(r.seconds / 60)} min`);
      return 'mix.wav';
    } catch (e) { pipe(dir, 'error', 0, String(e.message ?? e)); throw e; }
  }
  ctx.rpc('run', a => run(a.dir));
  ctx.bus.on('recording.finished', r => { if (ctx.settings.get().auto) { try { run(r.dir); } catch { /* reported */ } } });
};
