'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { toMono16k, splitForUpload, wavHeader } = require('../plugins/transcribe/audio');
const { splitParts } = require('../plugins/report');
const { payload } = require('../plugins/export-webhook');

const wav48 = (secs, amp) => {
  const frames = 48000 * secs, pcm = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i++) { const v = Math.round(amp * Math.sin(i / 20)); pcm.writeInt16LE(v, i * 4); pcm.writeInt16LE(v, i * 4 + 2); }
  return Buffer.concat([wavHeader(pcm.length, 48000, 2), pcm]);
};

test('downsamples 48k stereo to 16k mono', () => {
  assert.equal(toMono16k(wav48(1, 1000)).length, 16000 * 2);
});
test('silent audio produces no chunks (no hallucination fodder)', () => {
  assert.equal(splitForUpload(toMono16k(wav48(5, 0))).length, 0);
});
test('long audio is split below the limit with correct offsets', () => {
  const chunks = splitForUpload(toMono16k(wav48(130, 4000)), { maxSeconds: 60 });
  assert.ok(chunks.length >= 3);
  assert.equal(chunks[0].offset, 0);
  for (const c of chunks) assert.ok((c.wav.length - 44) / 32000 <= 60.1);
});
test('long transcripts are split on paragraph boundaries', () => {
  const text = Array.from({ length: 50 }, (_, i) => `[00:00:${i}] **A:** ${'x'.repeat(900)}`).join('\n\n');
  const parts = splitParts(text, 10000);
  assert.ok(parts.length > 3 && parts.every(p => p.length < 11000));
  assert.equal(parts.join('\n\n'), text);
});
test('webhook payload shapes', () => {
  assert.deepEqual(payload('slack', 't', 'm'), { text: 'm' });
  assert.ok(payload('discord', 't', 'x'.repeat(5000)).content.length < 2000);
});
