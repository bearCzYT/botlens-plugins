'use strict';
// Generates registry.json: one entry per plugin folder, with a SHA-256 for every file.
// BotLens verifies these hashes before installing anything. Run after every change: npm run registry
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');

const root = path.join(__dirname, '..');
const walk = (dir, base = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? walk(path.join(dir, e.name), `${base}${e.name}/`) : [`${base}${e.name}`]);

const plugins = fs.readdirSync(path.join(root, 'plugins')).sort().map(id => {
  const dir = path.join(root, 'plugins', id);
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
  if (m.id !== id) throw new Error(`plugin.json id mismatch in ${id}`);
  return {
    id, name: m.name, version: m.version, description: m.description ?? '', apiVersion: m.apiVersion ?? 1, requires: m.requires ?? [],
    files: walk(dir).sort().map(p => ({ path: p, sha256: createHash('sha256').update(fs.readFileSync(path.join(dir, p))).digest('hex') })),
  };
});
fs.writeFileSync(path.join(root, 'registry.json'), JSON.stringify({ version: 1, plugins }, null, 2) + '\n');
console.log(`registry.json: ${plugins.length} plugins`);
