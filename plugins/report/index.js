'use strict';
const fs = require('fs');
const path = require('path');
const VENDORS = require('./vendors');

const PROMPT = `You write meeting reports from a speaker-labelled transcript. Each line looks like
"[hh:mm:ss] **Speaker:** text". Attribute statements, decisions and tasks to the right speaker by name.
Output Markdown with sections: Summary, Decisions, Action items (owner, task, due if mentioned),
Open questions, and Per-speaker highlights.
Note who responds to whom (e.g. "X objected to Y's proposal"). Use only information present in the transcript. Write in the language of the transcript.`;
const PART_PROMPT = `You receive one part of a long, speaker-labelled meeting transcript. Write detailed notes for this part:
key points, decisions, action items with owners, open questions. Keep speaker names. Use only the text given.`;
const MERGE_PROMPT = PROMPT + `\nThe input is a set of notes made from consecutive parts of the transcript; merge them into one report and deduplicate.`;
const PART_CHARS = 24000;
const SINGLE_MAX = 48000;

/** Splits the transcript at paragraph boundaries into parts of roughly `size` characters. */
function splitParts(text, size = PART_CHARS) {
  const parts = []; let cur = '';
  for (const para of text.split(/\n\n/)) {
    if (cur && cur.length + para.length > size) { parts.push(cur); cur = ''; }
    cur += (cur ? '\n\n' : '') + para;
  }
  if (cur) parts.push(cur);
  return parts;
}

exports.splitParts = splitParts;
exports.activate = function activate(ctx) {
  const pipe = (dir, state, pct, detail = '') => ctx.bus.emit('pipeline', { dir, stage: 'report', state, pct, detail });

  function conn() {
    const { connectionId } = ctx.settings.get();
    const c = ctx.connections.get(connectionId);
    if (!c) throw new Error('No LLM connection selected');
    const preset = VENDORS.find(v => v.id === c.config.vendor);
    return {
      key: ctx.connections.secret(c.id) ?? '',
      protocol: c.config.protocol || preset?.protocol || 'openai',
      base: (c.config.endpoint || preset?.endpoint || '').replace(/\/+$/, ''),
      model: c.config.model || preset?.model,
      apiVersion: c.config.apiVersion || '2024-10-21',
    };
  }

  async function complete(system, text) {
    const c = conn();
    if (!c.model || !c.base) throw new Error('LLM connection needs an endpoint and a model');
    const fail = async r => { throw new Error(`LLM error ${r.status}: ${(await r.text()).slice(0, 300)}`); };
    if (c.protocol === 'anthropic') {
      const r = await fetch(`${c.base}/v1/messages`, {
        method: 'POST', signal: AbortSignal.timeout(300000),
        headers: { 'content-type': 'application/json', 'x-api-key': c.key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: c.model, max_tokens: 4096, system, messages: [{ role: 'user', content: text }] }),
      });
      if (!r.ok) await fail(r);
      const j = await r.json();
      return (j.content ?? []).map(b => b.text ?? '').join('');
    }
    const azure = c.protocol === 'azure';
    const url = azure ? `${c.base}/chat/completions?api-version=${c.apiVersion}` : `${c.base}/chat/completions`;
    const headers = { 'content-type': 'application/json' };
    if (c.key) headers[azure ? 'api-key' : 'Authorization'] = azure ? c.key : `Bearer ${c.key}`;
    const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(300000), headers, body: JSON.stringify({ model: c.model, messages: [{ role: 'system', content: system }, { role: 'user', content: text }] }) });
    if (!r.ok) await fail(r);
    const j = await r.json();
    return j.choices?.[0]?.message?.content ?? '';
  }

  function header(dir) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, 'meeting.json'), 'utf8'));
      return `Meeting in voice channel "${m.channel}", started ${new Date(m.startedAt).toISOString()}, ${Math.round(m.durationMs / 60000)} min.\n` +
        `Participants (speakers): ${m.tracks.map(t => t.name).join(', ')}\n\nTranscript:\n`;
    } catch { return ''; }
  }

  async function glossaryNote() {
    try { const g = await ctx.call('transcribe.glossary'); return g ? 'Glossary (correct spellings): ' + g + '\n\n' : ''; } catch { return ''; }
  }

  async function make(dir, text) {
    pipe(dir, 'running', 10, 'Waiting for the LLM');
    try {
      const head = (await glossaryNote()) + header(dir);
      let out;
      if (text.length <= SINGLE_MAX) out = await complete(PROMPT, head + text);
      else {
        const parts = splitParts(text);
        const notes = [];
        for (let i = 0; i < parts.length; i++) {
          pipe(dir, 'running', Math.round(10 + (i / parts.length) * 70), `Long meeting: summarising part ${i + 1}/${parts.length}`);
          notes.push(`### Part ${i + 1}\n` + await complete(PART_PROMPT, head + parts[i]));
        }
        pipe(dir, 'running', 85, 'Merging notes');
        out = await complete(MERGE_PROMPT, head + notes.join('\n\n'));
      }
      const file = path.join(dir, 'report.md');
      fs.writeFileSync(file, out, 'utf8');
      pipe(dir, 'done', 100, 'report.md');
      ctx.bus.emit('report.ready', { dir, file });
      const { postChannelId } = ctx.settings.get();
      if (postChannelId) ctx.bus.emit('report.deliver', { channelId: postChannelId, dir, file, text: out });
      return file;
    } catch (e) {
      pipe(dir, 'error', 0, String(e.message ?? e));
      throw e;
    }
  }

  ctx.rpc('complete', a => complete(String(a.system), String(a.text)));
  ctx.rpc('run', a => make(a.dir, fs.readFileSync(path.join(a.dir, 'transcript.md'), 'utf8')));
  ctx.bus.on('transcript.ready', t => {
    const s = ctx.settings.get();
    if (!s.auto) return pipe(t.dir, 'skipped', 0, 'Automatic report is off');
    if (!s.connectionId) return pipe(t.dir, 'skipped', 0, 'No LLM connection selected (Plugins tab)');
    make(t.dir, t.text).catch(() => { /* reported through the pipeline event */ });
  });
};
