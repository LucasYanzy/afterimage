'use strict';
// Which transcript is "this conversation", and the person's pins.
//
// Hooks see the session id and transcript path; the MCP server doesn't. Both
// are children of the same Claude Code / Codex process, so a hook records the
// session under its parent pid and the server looks up its own parent pid.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HOME = () => process.env.AFTERIMAGE_HOME || path.join(os.homedir(), '.afterimage');
const liveFile = pid => path.join(HOME(), 'live', `${pid}.json`);

function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function parentOf(pid) {
  if (process.platform === 'win32') return null;
  try {
    const out = require('node:child_process').execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] });
    const n = Number(out.trim());
    return n > 1 ? n : null;
  } catch { return null; }
}

/**
 * Called from a hook: remember which transcript this host process is on.
 * A hook may run under an extra shell, so record its grandparent as well.
 */
function register({ host, sessionId, transcript, cwd }, pid = process.ppid) {
  if (!transcript) return;
  const text = JSON.stringify({ host, sessionId, transcript, cwd, at: Date.now() });
  for (const p of new Set([pid, parentOf(pid)].filter(Boolean))) writePrivate(liveFile(p), text);
}

function claudeProjects() {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
}

function newest(files) {
  let best = null;
  for (const f of files) {
    try {
      const m = fs.statSync(f).mtimeMs;
      if (!best || m > best.m) best = { f, m };
    } catch { /* gone */ }
  }
  return best && best.f;
}

function walk(dir, depth, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth > 0) walk(p, depth - 1, out);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

// Claude names a project folder after its path with every non-alphanumeric character as "-".
const claudeFolder = cwd => cwd.replace(/[^a-zA-Z0-9]/g, '-');

/** The transcript for this conversation, most reliable source first. */
function resolve({ transcript, pid = process.ppid, cwd = process.cwd() } = {}) {
  if (process.env.AFTERIMAGE_TRANSCRIPT) return process.env.AFTERIMAGE_TRANSCRIPT;
  if (transcript) return transcript;
  try {
    const live = JSON.parse(fs.readFileSync(liveFile(pid), 'utf8'));
    if (live.transcript && fs.existsSync(live.transcript)) return live.transcript;
  } catch { /* no hook has run yet in this session */ }
  // Fallbacks: the newest transcript for this folder.
  const claude = newest(walk(path.join(claudeProjects(), claudeFolder(cwd)), 0, []));
  if (claude) return claude;
  const codexDir = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
  return newest(walk(codexDir, 3, []).filter(f => {
    try { return fs.readFileSync(f, 'utf8').slice(0, 20_000).includes(JSON.stringify(cwd).slice(1, -1)); } catch { return false; }
  }));
}

/**
 * The newest transcript with at least one compaction: this folder's first,
 * then any project. For "what did my last long session lose?" from a new one.
 */
function recentCompacted({ cwd = process.cwd(), exclude } = {}) {
  const marker = '"subtype":"compact_boundary"';
  const hasCompaction = f => {
    try { return fs.readFileSync(f, 'utf8').includes(marker); } catch { return false; }
  };
  const pick = files => {
    const sorted = files.filter(f => f !== exclude).map(f => { try { return [f, fs.statSync(f).mtimeMs]; } catch { return [f, 0]; } })
      .sort((a, b) => b[1] - a[1]).map(x => x[0]);
    return sorted.slice(0, 60).find(hasCompaction) || null;
  };
  const local = pick(walk(path.join(claudeProjects(), claudeFolder(cwd)), 0, []));
  if (local) return local;
  const everywhere = pick(walk(claudeProjects(), 1, []));
  if (everywhere) return everywhere;
  const codexDir = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
  const codexMarker = '"type":"compacted"';
  return walk(codexDir, 3, []).map(f => { try { return [f, fs.statSync(f).mtimeMs]; } catch { return [f, 0]; } })
    .sort((a, b) => b[1] - a[1]).map(x => x[0]).slice(0, 60)
    .find(f => { try { return fs.readFileSync(f, 'utf8').includes(codexMarker); } catch { return false; } }) || null;
}

// ---- Pins -------------------------------------------------------------

const pinFile = sessionId => path.join(HOME(), 'pins', `${String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);

function pins(sessionId) {
  try { return JSON.parse(fs.readFileSync(pinFile(sessionId), 'utf8')); } catch { return []; }
}

function addPin(sessionId, text) {
  const list = pins(sessionId);
  const clean = String(text).trim().slice(0, 2_000);
  if (!clean) throw new Error('Nothing to pin.');
  if (list.length >= 30) throw new Error('Up to 30 pins per conversation; remove one first.');
  const id = (list.reduce((m, p) => Math.max(m, p.id), 0) || 0) + 1;
  list.push({ id, text: clean, at: new Date().toISOString() });
  writePrivate(pinFile(sessionId), JSON.stringify(list, null, 2));
  return list;
}

function removePin(sessionId, id) {
  const list = pins(sessionId).filter(p => p.id !== Number(id));
  writePrivate(pinFile(sessionId), JSON.stringify(list, null, 2));
  return list;
}

module.exports = { register, resolve, recentCompacted, pins, addPin, removePin, claudeFolder, HOME };
