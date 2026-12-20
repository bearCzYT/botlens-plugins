'use strict';
const { sendMail } = require('./smtp');

exports.activate = function activate(ctx) {
  ctx.exporters.register({
    id: 'email', label: 'E-mail (SMTP)',
    fields: [
      { key: 'to', label: 'To (comma separated)', type: 'text', placeholder: 'team@example.com' },
      { key: 'subject', label: 'Subject', type: 'text', placeholder: '(default: the meeting title)' },
    ],
    async run(input, o) {
      const c = ctx.connections.get(ctx.settings.get().connectionId);
      if (!c) throw new Error('Select an SMTP connection in the Export: e-mail plugin settings');
      if (!o.to) throw new Error('Recipient is required');
      await sendMail({
        host: c.config.host, port: Number(c.config.port || 465), secure: c.config.secure || 'tls',
        user: c.config.user, pass: ctx.connections.secret(c.id), from: c.config.from,
        to: o.to, subject: o.subject || input.title, text: input.markdown, html: input.html,
      });
      return { message: `E-mail sent to ${o.to}` };
    },
  });
};
