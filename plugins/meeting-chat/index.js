'use strict';

const SYSTEM = `You answer questions about the user's recorded meetings. You get excerpts of meeting reports and
speaker-labelled transcripts ("[hh:mm:ss] **Speaker:** text"), each under a heading with date and channel.
Answer only from them; if the answer is not there, say so. Mention who said it and in which meeting (date).
Be concise. Answer in the language of the question.`;
const BUDGET = 60000;

/** Builds the context for one question: recent meetings (report preferred) plus search hits. */
async function buildContext(ctx, question) {
  const n = Number(ctx.settings.get().meetings) || 5;
  const list = await ctx.call('recorder.list');
  let used = 0; const parts = [];
  const add = (title, text) => {
    const room = BUDGET - used; if (room < 500) return;
    const t = text.slice(0, Math.min(room, 14000)); used += t.length;
    parts.push(`## ${title}\n${t}`);
  };
  const label = r => `${new Date(r.startedAt).toISOString().slice(0, 16).replace('T', ' ')} – ${r.channel || 'recording'}`;
  for (const r of list.filter(x => !x.live).slice(0, n)) {
    const file = r.files.includes('report.md') ? 'report.md' : r.files.includes('transcript.md') ? 'transcript.md' : null;
    if (file) add(`${label(r)} (${file})`, await ctx.call('recorder.read', { dir: r.dir, file }));
  }
  const q = question.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 3).slice(0, 4).join(' ');
  if (q) {
    const hits = await ctx.call('recorder.search', { query: q }).catch(() => []);
    if (hits.length) add('Search hits', hits.slice(0, 12).map(h => `(${new Date(h.startedAt).toISOString().slice(0, 10)}, ${h.channel}) ${h.snippet}`).join('\n\n'));
  }
  return parts.join('\n\n');
}
exports.buildContext = buildContext;

function chunk(text, size = 1900) {
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}
exports.chunk = chunk;

exports.activate = function activate(ctx) {
  let queue = Promise.resolve();
  ctx.bus.on('discord.message', m => {
    const s = ctx.settings.get();
    if (!s.chatChannelId || m.channelId !== s.chatChannelId || m.bot || !m.content?.trim()) return;
    const allowed = String(s.allowedUsers || '').split(/[,\s]+/).filter(Boolean);
    if (allowed.length && !allowed.includes(m.authorId)) return;
    queue = queue.then(async () => {
      try {
        const context = await buildContext(ctx, m.content);
        if (!context) { await ctx.call('discord.sendMessage', { channelId: m.channelId, content: 'There are no transcripts or reports yet.', replyTo: m.id, noMentions: true }); return; }
        const answer = await ctx.call('report.complete', { system: SYSTEM, text: `${context}\n\n---\nQuestion: ${m.content}` });
        const parts = chunk(answer || '(empty answer)');
        for (let i = 0; i < parts.length; i++) await ctx.call('discord.sendMessage', { channelId: m.channelId, content: parts[i], replyTo: i === 0 ? m.id : undefined, noMentions: true });
      } catch (e) {
        await ctx.call('discord.sendMessage', { channelId: m.channelId, content: `⚠ ${String(e.message ?? e).slice(0, 300)}`, replyTo: m.id, noMentions: true }).catch(() => {});
      }
    });
  });
};
