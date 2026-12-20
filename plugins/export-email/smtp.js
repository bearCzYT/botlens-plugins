'use strict';
const net = require('net');
const tls = require('tls');

const b64 = (s, wrap) => { const x = Buffer.from(s, 'utf8').toString('base64'); return wrap ? x.replace(/(.{76})/g, '$1\r\n') : x; };
const encodeHeader = s => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

/** Header values must be a single line; addresses must look like addresses. */
const ADDR = /^[^\s<>"',;\r\n]+@[^\s<>"',;\r\n]+$/;
function checkAddresses(list, what) {
  const items = list.split(/[,;]\s*/).map(x => x.trim()).filter(Boolean);
  if (!items.length || !items.every(a => ADDR.test(a))) throw new Error(`Invalid ${what} address`);
  return items;
}

/** Builds a multipart/alternative message (plain + HTML), base64 bodies, CRLF line endings. */
function buildMessage({ from, to, subject, text, html }) {
  const boundary = '=_botlens_' + Math.random().toString(36).slice(2);
  return [
    `From: ${from.replace(/[\r\n]+/g, ' ')}`, `To: ${to}`, `Subject: ${encodeHeader(subject)}`, 'MIME-Version: 1.0', `Date: ${new Date().toUTCString()}`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(text, true),
    `--${boundary}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(html, true),
    `--${boundary}--`, '',
  ].join('\r\n');
}

/** Minimal SMTP client: implicit TLS, STARTTLS or plain; AUTH PLAIN. */
async function sendMail(o) {
  const secure = o.secure || 'tls';
  const fromAddr = o.from.replace(/^.*<|>.*$/g, '').trim();
  checkAddresses(fromAddr, 'sender');
  const rcpts = checkAddresses(o.to, 'recipient');
  o = { ...o, to: rcpts.join(', ') };
  if (secure === 'none' && o.user && !['localhost', '127.0.0.1', '::1'].includes(o.host)) throw new Error('Refusing to send a password over an unencrypted connection; use TLS or STARTTLS');
  let sock = await new Promise((res, rej) => {
    const s = secure === 'tls' ? tls.connect({ host: o.host, port: o.port, servername: o.host }, () => res(s)) : net.connect({ host: o.host, port: o.port }, () => res(s));
    s.once('error', rej); s.setTimeout(20000, () => rej(new Error('SMTP timeout')));
  });
  let buf = '';
  let waiter;
  const feed = d => { buf += d.toString('utf8'); waiter?.(); };
  const attach = s => { s.on('data', feed); };
  attach(sock);
  const reply = () => new Promise((res, rej) => {
    const check = () => {
      const lines = buf.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) { const text = lines.slice(0, i + 1).join('\n'); buf = lines.slice(i + 1).join('\r\n'); waiter = undefined; return res({ code: +text.slice(0, 3), text }); }
      }
    };
    waiter = check; check();
    sock.once('error', rej);
  });
  const cmd = async (line, ok) => {
    if (line) sock.write(line + '\r\n');
    const r = await reply();
    if (!ok.includes(r.code)) throw new Error(`SMTP ${r.code}: ${r.text.split('\n').pop()}`);
    return r;
  };
  const timer = setTimeout(() => sock.destroy(new Error('SMTP timeout')), 45000);
  try {
    await cmd(null, [220]);
    await cmd('EHLO botlens', [250]);
    if (secure === 'starttls') {
      await cmd('STARTTLS', [220]);
      sock.removeAllListeners('data');
      sock = tls.connect({ socket: sock, servername: o.host });
      attach(sock);
      await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
      await cmd('EHLO botlens', [250]);
    }
    if (o.user) await cmd('AUTH PLAIN ' + Buffer.from(`\0${o.user}\0${o.pass ?? ''}`).toString('base64'), [235]);
    await cmd(`MAIL FROM:<${fromAddr}>`, [250]);
    for (const rcpt of rcpts) await cmd(`RCPT TO:<${rcpt}>`, [250, 251]);
    await cmd('DATA', [354]);
    const body = buildMessage(o).replace(/\r\n\./g, '\r\n..');
    await cmd(body + '\r\n.', [250]);
    await cmd('QUIT', [221]).catch(() => {});
  } finally { clearTimeout(timer); sock.destroy(); }
}

module.exports = { sendMail, buildMessage, checkAddresses };
