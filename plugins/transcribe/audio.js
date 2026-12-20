'use strict';
// 48 kHz stereo s16 WAV (BotLens recorder format) -> 16 kHz mono, plus silence-aware chunking.

function wavHeader(dataBytes, rate, channels) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + dataBytes, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * channels * 2, 28); h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(dataBytes, 40);
  return h;
}

/** Returns raw 16 kHz mono s16le PCM. */
function toMono16k(wav) {
  const pcm = wav.subarray(44);
  const frames = Math.floor(pcm.length / 4);
  const n = Math.floor(frames / 3);
  const out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < 3; k++) { const o = (i * 3 + k) * 4; sum += pcm.readInt16LE(o) + pcm.readInt16LE(o + 2); }
    out.writeInt16LE(Math.round(sum / 6), i * 2);
  }
  return out;
}

const RATE = 16000;
function rms(pcm, from = 0, to = pcm.length) {
  let s = 0, n = 0;
  for (let i = from; i + 1 < to; i += 2) { const v = pcm.readInt16LE(i); s += v * v; n++; }
  return n ? Math.sqrt(s / n) : 0;
}

/**
 * Splits raw PCM into chunks of at most `maxSeconds`, cutting at the quietest half-second
 * of the last 30 s of each chunk. Chunks that are (almost) silent are dropped:
 * sending silence to Whisper makes it hallucinate text.
 * Returns [{ offset (seconds), wav (Buffer) }].
 */
function splitForUpload(pcm, { maxSeconds = 600, silenceRms = 150 } = {}) {
  const bytesPerSec = RATE * 2;
  const win = bytesPerSec / 2;
  const chunks = [];
  let start = 0;
  while (start < pcm.length) {
    let end = Math.min(pcm.length, start + maxSeconds * bytesPerSec);
    if (end < pcm.length) {
      let best = end, bestRms = Infinity;
      for (let p = end - 30 * bytesPerSec; p < end - win; p += win) {
        if (p <= start) continue;
        const r = rms(pcm, p, p + win);
        if (r < bestRms) { bestRms = r; best = p + win / 2; }
      }
      end = best - (best % 2);
    }
    const part = pcm.subarray(start, end);
    if (rms(part) >= silenceRms) chunks.push({ offset: start / bytesPerSec, wav: Buffer.concat([wavHeader(part.length, RATE, 1), part]) });
    start = end;
  }
  return chunks;
}

module.exports = { wavHeader, toMono16k, splitForUpload, rms };
