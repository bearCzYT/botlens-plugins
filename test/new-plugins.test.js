const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parse, toMarkdown } = require('../plugins/action-items/index.js');
const { chunk } = require('../plugins/meeting-chat/index.js');
const { mixDown } = require('../plugins/audio-post/index.js');

test('action items: parses JSON wrapped in code fences and renders Markdown', () => {
  const r = parse('```json\n{"actions":[{"owner":"Ann","task":"Send offer","due":"Friday"}],"decisions":["Ship v2"]}\n```');
  assert.equal(r.actions[0].owner, 'Ann');
  const md = toMarkdown(r);
  assert.ok(md.includes('**Ann** – Send offer _(by Friday)_') && md.includes('- Ship v2'));
  assert.throws(() => parse('no json here'));
});

test('meeting chat splits long answers below the Discord limit', () => {
  const parts = chunk('x'.repeat(4500));
  assert.equal(parts.length, 3);
  assert.ok(parts.every(p => p.length <= 1900));
});

function wav(samples) {
  const data = Buffer.alloc(samples.length * 4);
  samples.forEach((v, i) => { data.writeInt16LE(v, i * 4); data.writeInt16LE(v, i * 4 + 2); });
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.write('WAVE', 8); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

test('audio mix: sums tracks, normalises the peak', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mix-'));
  const a = path.join(d, 'a.wav'), b = path.join(d, 'b.wav');
  fs.writeFileSync(a, wav(new Array(4800).fill(20000))); fs.writeFileSync(b, wav(new Array(4800).fill(20000)));
  const r = mixDown([a, b], path.join(d, 'mix.wav'), false);
  const out = fs.readFileSync(path.join(d, 'mix.wav'));
  assert.equal(out.readUInt32LE(40), 4800 * 4);
  assert.ok(Math.abs(out.readInt16LE(44) - 32767 * 0.89) < 3);
  assert.ok(Math.abs(r.seconds - 0.1) < 0.001);
});
