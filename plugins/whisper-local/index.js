'use strict';
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { spawn, execFile } = require('child_process');

const PORT = 8178;
const MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,40}$/i;
let stopFn;

exports.activate = function activate(ctx) {
  const stateFile = path.join(ctx.dataDir, 'state.json');
  let st = { installed: false, model: 'base', variant: 'cpu', exe: '', connectionId: '' };
  try { st = { ...st, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) }; } catch { /* first run */ }
  const save = () => fs.writeFileSync(stateFile, JSON.stringify(st, null, 2));
  let proc, lastError = '';
  const progress = (phase, pct) => ctx.bus.emit('addon.progress', { id: 'whisper-local', phase, pct });
  let installing = false;
  const running = () => !!proc && proc.exitCode === null;

  /** Streams a URL to disk and returns the SHA-256 of what was written. */
  async function download(url, dest, phase) {
    const r = await fetch(url, { headers: { 'user-agent': 'botlens' } });
    if (!r.ok || !r.body) throw new Error(`Download failed (${r.status}) ${url}`);
    const total = Number(r.headers.get('content-length') ?? 0);
    const out = fs.createWriteStream(dest);
    const hash = createHash('sha256');
    let got = 0;
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length; hash.update(value);
      if (!out.write(value)) await new Promise(res => out.once('drain', () => res()));
      progress(phase, total ? Math.round((got / total) * 100) : 0);
    }
    await new Promise((res, rej) => out.end(e => (e ? rej(e) : res())));
    return hash.digest('hex');
  }

  async function findAsset(variant) {
    const r = await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=30', { signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'botlens' } });
    if (!r.ok) throw new Error(`GitHub API error ${r.status}`);
    const wanted = variant === 'cuda'
      ? [/^whisper-bin-win-cuda-12.*-x64\.zip$/, /^whisper-cublas-12.*-bin-x64\.zip$/] : [/^whisper-bin-x64\.zip$/];
    for (const rel of await r.json()) for (const re of wanted) {
      const a = (rel.assets ?? []).find(x => re.test(x.name));
      if (a) return { url: a.browser_download_url, sha256: String(a.digest ?? '').replace(/^sha256:/, '') };
    }
    throw new Error('No matching whisper.cpp Windows release found');
  }

  /** The Hugging Face LFS hash of a model file (first response, before the CDN redirect). */
  async function modelSha(url) {
    const r = await fetch(url, { signal: AbortSignal.timeout(30000), method: 'HEAD', redirect: 'manual', headers: { 'user-agent': 'botlens' } });
    return String(r.headers.get('x-linked-etag') ?? '').replace(/"/g, '');
  }

  /** Streaming SHA-256 (models are up to ~3 GB; never read them into memory). */
  const hashFile = f => new Promise((res, rej) => {
    const h = createHash('sha256'); const s = fs.createReadStream(f);
    s.on('data', d => h.update(d)); s.on('error', rej); s.on('end', () => res(h.digest('hex')));
  });

  const findExe = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { const f = findExe(p); if (f) return f; }
      else if (e.name.toLowerCase() === 'whisper-server.exe') return p;
    }
    return '';
  };
  const unzip = (zip, dest) => new Promise((res, rej) =>
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $args[0] -DestinationPath $args[1] -Force', zip, dest], e => (e ? rej(e) : res())));

  function stop() { if (running()) proc.kill(); proc = undefined; }

  async function start() {
    if (!st.installed || running()) return;
    lastError = '';
    const model = path.join(ctx.dataDir, 'models', `ggml-${st.model}.bin`);
    proc = spawn(st.exe, ['-m', model, '--host', '127.0.0.1', '--port', String(PORT), '--inference-path', '/v1/audio/transcriptions', '-l', 'auto'],
      { cwd: path.dirname(st.exe), windowsHide: true });
    let tail = '';
    proc.stderr?.on('data', d => { tail = (tail + d).slice(-600); });
    proc.on('exit', code => { if (code) lastError = `whisper-server exited (${code}): ${tail.trim().slice(-200)}`; });
    proc.on('error', e => { lastError = String(e.message); });
    await new Promise(r => setTimeout(r, 1200));
  }

  async function install() {
    if (process.platform !== 'win32') throw new Error('Automatic install is Windows-only for now');
    if (installing) throw new Error('An install is already running');
    const { model, variant } = ctx.settings.get();
    if (!MODEL_RE.test(String(model))) throw new Error('Invalid model name');
    installing = true;
    try { await doInstall(model, variant); } finally { installing = false; }
  }

  async function doInstall(model, variant) {
    stop();
    const bin = path.join(ctx.dataDir, 'bin'), models = path.join(ctx.dataDir, 'models');
    fs.mkdirSync(models, { recursive: true });
    progress('Looking up release', 0);
    const asset = await findAsset(variant);
    if (!asset.sha256) throw new Error('GitHub did not provide a checksum for this release; refusing to install');
    const zip = path.join(ctx.dataDir, 'whisper.zip');
    const zipHash = await download(asset.url, zip, 'Downloading whisper.cpp');
    if (zipHash !== asset.sha256) { fs.rmSync(zip, { force: true }); throw new Error('Checksum mismatch for whisper.cpp; install aborted'); }
    progress('Extracting', 0);
    fs.rmSync(bin, { recursive: true, force: true });
    await unzip(zip, bin);
    fs.rmSync(zip, { force: true });
    const exe = findExe(bin);
    if (!exe) throw new Error('whisper-server.exe not found in the downloaded release');
    const modelFile = path.join(models, `ggml-${model}.bin`);
    const murl = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${model}.bin`;
    const want = await modelSha(murl);
    if (!want) throw new Error('Could not obtain a checksum for the model; refusing to install');
    if (!fs.existsSync(modelFile) || await hashFile(modelFile) !== want) {
      const got = await download(murl, modelFile + '.part', `Downloading model ${model}`);
      if (got !== want) { fs.rmSync(modelFile + '.part', { force: true }); throw new Error('Checksum mismatch for the model; install aborted'); }
      fs.renameSync(modelFile + '.part', modelFile);
    }
    if (st.connectionId) ctx.connections.remove(st.connectionId);
    const c = ctx.connections.create({ kind: 'stt', name: 'Local Whisper', config: { endpoint: `http://127.0.0.1:${PORT}/v1`, model, addon: 'whisper-local' } });
    st = { ...st, installed: true, model, variant, exe, connectionId: c.id };
    save(); progress('Done', 100);
    // Let the transcription plugin use it if the user has not chosen anything yet.
    ctx.bus.emit('settings.suggest', { pluginId: 'transcribe', patch: { connectionId: c.id }, onlyIfEmpty: 'connectionId' });
    await start();
  }

  ctx.rpc('status', () => {
    if (!st.installed) return { text: 'Not installed. Pick a model and click Install.', state: 'off' };
    if (lastError) return { text: lastError, state: 'warn' };
    return { text: `Installed (${st.model}, ${st.variant}). ${running() ? `Running on 127.0.0.1:${PORT}` : 'Stopped'}.`, state: running() ? 'ok' : 'off' };
  });
  ctx.rpc('install', install);
  ctx.rpc('start', start);
  ctx.rpc('stop', () => { stop(); });
  ctx.rpc('uninstall', () => {
    stop();
    if (st.connectionId) ctx.connections.remove(st.connectionId);
    fs.rmSync(path.join(ctx.dataDir, 'bin'), { recursive: true, force: true });
    fs.rmSync(path.join(ctx.dataDir, 'models'), { recursive: true, force: true });
    st = { ...st, installed: false, exe: '', connectionId: '' }; save();
  });

  stopFn = stop;
  if (st.installed && ctx.settings.get().autostart) void start();
};

exports.deactivate = function deactivate() { stopFn?.(); };
