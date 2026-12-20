'use strict';

const RATE_IN = 48000;
const MAX_BYTES = RATE_IN * 4 * 15; // flush at 15 s of speech
const MIN_BYTES = RATE_IN * 4 * 0.4;

function wav16kMono(pcm48) {
  const frames = Math.floor(pcm48.length / 4), n = Math.floor(frames / 3);
  const out = Buffer.alloc(44 + n * 2);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < 3; k++) { const o = (i * 3 + k) * 4; s += pcm48.readInt16LE(o) + pcm48.readInt16LE(o + 2); }
    const v = Math.round(s / 6); energy += v * v; out.writeInt16LE(v, 44 + i * 2);
  }
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * 2, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(16000, 24); out.writeUInt32LE(32000, 28);
  out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(n * 2, 40);
  return { wav: out, rms: Math.sqrt(energy / Math.max(1, n)) };
}

exports.activate = function activate(ctx) {
  let on = false;
  stopCaptions = () => { if (on) { on = false; ctx.bus.emit('captions.state', { on: false }); } };
  const bufs = new Map();   // userId -> { chunks, bytes, timer }
  const names = new Map();  // userId -> display name
  let queue = Promise.resolve();

  ctx.bus.on('voice.state', s => { for (const m of s.members ?? []) names.set(m.id, m.name); });

  async function send(userId, pcm) {
    if (pcm.length < MIN_BYTES) return;
    const { wav, rms } = wav16kMono(pcm);
    if (rms < 150) return;
    const c = ctx.connections.get(ctx.settings.get().connectionId);
    if (!c) { ctx.bus.emit('plugin.error', { plugin: 'captions', message: 'Select a speech-to-text connection in the plugin settings' }); return; }
    const key = ctx.connections.secret(c.id);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'utt.wav');
    form.append('model', c.config.model || 'whisper-1');
    form.append('response_format', 'json');
    if (c.config.language) form.append('language', c.config.language);
    const r = await fetch(c.config.endpoint.replace(/\/+$/, '') + '/audio/transcriptions', { method: 'POST', signal: AbortSignal.timeout(60000), body: form, headers: key ? { Authorization: `Bearer ${key}` } : {} });
    if (!r.ok) throw new Error(`STT ${r.status}`);
    const text = String((await r.json()).text ?? '').trim();
    if (text) ctx.bus.emit('caption', { userId, name: names.get(userId) ?? userId, text, at: Date.now() });
  }

  function flush(userId) {
    const b = bufs.get(userId);
    if (!b || !b.bytes) return;
    clearTimeout(b.timer);
    const pcm = Buffer.concat(b.chunks);
    b.chunks = []; b.bytes = 0;
    queue = queue.then(() => send(userId, pcm)).catch(e => ctx.bus.emit('plugin.error', { plugin: 'captions', message: String(e.message ?? e) }));
  }

  ctx.bus.on('voice.pcm', ({ userId, pcm }) => {
    if (!on) return;
    let b = bufs.get(userId);
    if (!b) bufs.set(userId, (b = { chunks: [], bytes: 0, timer: undefined }));
    b.chunks.push(pcm); b.bytes += pcm.length;
    clearTimeout(b.timer);
    if (b.bytes >= MAX_BYTES) flush(userId); else b.timer = setTimeout(() => flush(userId), 700);
  });

  ctx.rpc('toggle', () => {
    on = !on;
    if (!on) for (const id of bufs.keys()) flush(id);
    ctx.bus.emit('captions.state', { on });
    return { on };
  });
};

let stopCaptions;
exports.deactivate = function deactivate() { stopCaptions?.(); };
