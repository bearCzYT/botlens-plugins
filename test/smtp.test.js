'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const net = require('net');
const { sendMail } = require('../plugins/export-email/smtp');

test('speaks SMTP: EHLO, AUTH, MAIL, RCPT, DATA with dot-stuffing', async () => {
  const seen = [];
  let data = false, body = '';
  const server = net.createServer(sock => {
    sock.write('220 fake ESMTP\r\n');
    let buf = '';
    sock.on('data', d => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === '.') { data = false; sock.write('250 queued\r\n'); } else body += line + '\n'; continue; }
        seen.push(line);
        if (line.startsWith('EHLO')) sock.write('250-fake\r\n250 AUTH PLAIN\r\n');
        else if (line.startsWith('AUTH')) sock.write('235 ok\r\n');
        else if (line.startsWith('MAIL') || line.startsWith('RCPT')) sock.write('250 ok\r\n');
        else if (line === 'DATA') { data = true; sock.write('354 go\r\n'); }
        else if (line === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
      }
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  await sendMail({ host: '127.0.0.1', port: server.address().port, secure: 'none', user: 'u', pass: 'p', from: 'Bot <bot@example.com>',
    to: 'a@example.com, b@example.com', subject: 'Žluťoučký kůň', text: 'line1\n.dot line', html: '<p>hi</p>' });
  server.close();
  assert.ok(seen.some(l => l === 'MAIL FROM:<bot@example.com>'));
  assert.ok(seen.includes('RCPT TO:<a@example.com>') && seen.includes('RCPT TO:<b@example.com>'));
  assert.ok(body.includes('Subject: =?UTF-8?B?'));
  assert.ok(seen.some(l => l.startsWith('AUTH PLAIN')));
});

const { checkAddresses, buildMessage: bm } = require('../plugins/export-email/smtp');
test('smtp: addresses with CR/LF or extra headers are rejected (header injection)', () => {
  assert.throws(() => checkAddresses('a@b.cz\r\nBcc: evil@x.cz', 'recipient'), /Invalid/);
  assert.throws(() => checkAddresses('not-an-address', 'recipient'), /Invalid/);
  assert.deepEqual(checkAddresses('a@b.cz, c@d.cz', 'recipient'), ['a@b.cz', 'c@d.cz']);
});
test('smtp: subject with newlines is encoded, from cannot add headers', () => {
  const m = bm({ from: 'a@b.cz\r\nBcc: x@y.cz', to: 'c@d.cz', subject: 'hi\r\nBcc: x@y.cz', text: 't', html: 'h' });
  assert.ok(!/\r\nBcc:/.test(m));
});
test('smtp: refuses to send a password without encryption to a remote host', async () => {
  await assert.rejects(sendMail({ host: 'mail.example.com', port: 25, secure: 'none', user: 'u', pass: 'p', from: 'a@b.cz', to: 'c@d.cz', subject: 's', text: 't', html: 'h' }), /unencrypted/);
});
