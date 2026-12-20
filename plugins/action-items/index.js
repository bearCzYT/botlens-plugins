'use strict';
const fs = require('fs');
const path = require('path');

const PROMPT = `From a speaker-labelled meeting transcript ("[hh:mm:ss] **Speaker:** text") extract action items and decisions.
Reply with JSON only, no prose:
{"actions":[{"owner":"speaker name or 'unassigned'","task":"...","due":"date/time as said, or ''"}],"decisions":["..."]}
Only include what is clearly stated. Use the language of the transcript.`;

/** Finds the first JSON object in an LLM answer (models sometimes wrap it in code fences). */
function parse(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('The LLM did not return JSON');
  const j = JSON.parse(m[0]);
  return { actions: Array.isArray(j.actions) ? j.actions : [], decisions: Array.isArray(j.decisions) ? j.decisions : [] };
}
function toMarkdown(r) {
  const a = r.actions.map(x => `- [ ] **${x.owner || 'unassigned'}** – ${x.task}${x.due ? ` _(by ${x.due})_` : ''}`).join('\n') || '_None found._';
  const d = r.decisions.map(x => `- ${x}`).join('\n') || '_None found._';
  return `## Action items\n\n${a}\n\n## Decisions\n\n${d}\n`;
}
exports.parse = parse;
exports.toMarkdown = toMarkdown;

exports.activate = function activate(ctx) {
  const pipe = (dir, state, pct, detail = '') => ctx.bus.emit('pipeline', { dir, stage: 'actions', state, pct, detail });

  async function run(dir) {
    pipe(dir, 'running', 20, 'Asking the LLM');
    try {
      const text = fs.readFileSync(path.join(dir, 'transcript.md'), 'utf8').slice(0, 120000);
      const r = parse(await ctx.call('report.complete', { system: PROMPT, text }));
      const md = toMarkdown(r);
      fs.writeFileSync(path.join(dir, 'actions.md'), md, 'utf8');
      fs.writeFileSync(path.join(dir, 'actions.json'), JSON.stringify(r, null, 2), 'utf8');
      pipe(dir, 'done', 100, `${r.actions.length} action(s), ${r.decisions.length} decision(s)`);
      const ch = ctx.settings.get().postChannelId;
      if (ch && (r.actions.length || r.decisions.length)) {
        await ctx.call('discord.sendMessage', { channelId: ch, noMentions: true, embeds: [{
          title: 'Meeting action items', color: '#7c8cff', timestamp: true,
          fields: [
            ...(r.actions.length ? [{ name: 'Action items', value: r.actions.map(x => `• **${x.owner || 'unassigned'}** – ${x.task}${x.due ? ` (${x.due})` : ''}`).join('\n').slice(0, 1000), inline: false }] : []),
            ...(r.decisions.length ? [{ name: 'Decisions', value: r.decisions.map(x => `• ${x}`).join('\n').slice(0, 1000), inline: false }] : []),
          ],
        }] });
      }
      return md;
    } catch (e) { pipe(dir, 'error', 0, String(e.message ?? e)); throw e; }
  }

  ctx.rpc('run', a => run(a.dir));
  ctx.bus.on('transcript.ready', t => {
    if (!ctx.settings.get().auto) return;
    run(t.dir).catch(() => { /* reported through the pipeline event */ });
  });
};
