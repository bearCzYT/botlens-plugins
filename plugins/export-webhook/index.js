'use strict';

/** Payload shapes of the common incoming webhooks. Exported for tests. */
function payload(format, title, markdown) {
  switch (format) {
    case 'discord': {
      const text = markdown.length > 1900 ? markdown.slice(0, 1900) + '\n…(truncated)' : markdown;
      return { content: text };
    }
    case 'teams': return { text: markdown };
    case 'json': return { title, markdown };
    default: return { text: markdown }; // slack
  }
}
exports.payload = payload;

exports.activate = function activate(ctx) {
  ctx.exporters.register({
    id: 'webhook', label: 'Webhook (Slack / Teams / Discord)',
    fields: [
      { key: 'url', label: 'Webhook URL', type: 'password', placeholder: 'https://hooks.slack.com/…' },
      { key: 'format', label: 'Format: slack, teams, discord or json', type: 'text', default: 'slack' },
    ],
    async run(input, o) {
      const url = new URL(o.url || '');
      if (url.protocol !== 'https:') throw new Error('Webhook URL must be https');
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload((o.format || 'slack').toLowerCase(), input.title, input.markdown)), signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`Webhook returned ${r.status}`);
      return { message: `Posted to ${url.hostname}` };
    },
  });
};
