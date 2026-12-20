'use strict';
const fs = require('fs');
const path = require('path');
const { toMono16k, splitForUpload } = require('./audio');

/** Drop segments Whisper itself flags as probably not speech (common hallucinations on noise). */
const keep = s => !((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -0.8) && !((s.compression_ratio ?? 0) > 2.6);

exports.activate = function activate(ctx) {
  const pipe = (dir, state, pct, detail = '') => ctx.bus.emit('pipeline', { dir, stage: 'transcribe', state, pct, detail });

  async function post(c, key, wav, name) {
    const url = c.config.endpoint.replace(/\/+$/, '') + '/audio/transcriptions';
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), name);
    form.append('model', c.config.model || 'whisper-1');
    form.append('response_format', 'verbose_json');
    if (c.config.language) form.append('language', c.config.language);
    const gloss = String(ctx.settings.get().glossary || '').trim();
    if (gloss) form.append('prompt', gloss.slice(0, 400));
    const res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(900000), body: form, headers: key ? { Authorization: `Bearer ${key}` } : {} });
    if (!res.ok) throw new Error(`Transcription failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }

  async function transcribe(dir) {
    const { connectionId } = ctx.settings.get();
    const c = ctx.connections.get(connectionId);
    if (!c) throw new Error('No transcription connection selected');
    const key = ctx.connections.secret(c.id);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meeting.json'), 'utf8'));
    const segs = [];
    let i = 0;
    for (const t of meta.tracks) {
      const chunks = splitForUpload(toMono16k(fs.readFileSync(t.file)));
      let ci = 0;
      for (const ch of chunks) {
        pipe(dir, 'running', Math.round(((i + ci / Math.max(1, chunks.length)) / meta.tracks.length) * 100),
          `${t.name} (${i + 1}/${meta.tracks.length})${chunks.length > 1 ? `, part ${ci + 1}/${chunks.length}` : ''}`);
        const j = await post(c, key, ch.wav, path.basename(t.file));
        for (const s of j.segments ?? [{ start: 0, end: 0, text: j.text ?? '' }]) {
          if (String(s.text).trim() && keep(s)) segs.push({ start: s.start + ch.offset, text: String(s.text).trim(), speaker: t.name });
        }
        ci++;
      }
      i++;
    }
    segs.sort((a, b) => a.start - b.start);
    const fmt = s => new Date(s * 1000).toISOString().substr(11, 8);
    const md = segs.map(s => `[${fmt(s.start)}] **${s.speaker}:** ${s.text}`).join('\n\n');
    const file = path.join(dir, 'transcript.md');
    fs.writeFileSync(file, md || '(no speech detected)', 'utf8');
    pipe(dir, 'done', 100, `${segs.length} segments`);
    ctx.bus.emit('transcript.ready', { dir, file, text: md });
    return file;
  }

  const run = async dir => {
    try { return await transcribe(dir); }
    catch (e) { pipe(dir, 'error', 0, String(e.message ?? e)); throw e; }
  };

  ctx.rpc('glossary', () => String(ctx.settings.get().glossary || ''));
  ctx.rpc('run', a => run(a.dir));
  ctx.bus.on('recording.finished', rec => {
    const s = ctx.settings.get();
    if (!s.auto) return pipe(rec.dir, 'skipped', 0, 'Automatic transcription is off');
    if (!s.connectionId) return pipe(rec.dir, 'skipped', 0, 'No transcription connection selected (Plugins tab)');
    run(rec.dir).catch(() => { /* reported through the pipeline event */ });
  });
};
