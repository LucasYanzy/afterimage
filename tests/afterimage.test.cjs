'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..', 'plugin');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afterimage-'));
process.env.AFTERIMAGE_HOME = path.join(tmp, 'home');
const transcripts = require(path.join(root, 'server', 'transcripts.cjs'));
const session = require(path.join(root, 'server', 'session.cjs'));
const server = require(path.join(root, 'server', 'index.cjs'));

const jsonl = rows => rows.map(r => JSON.stringify(r)).join('\n') + '\n';
const user = (uuid, text, ts = '2026-11-20T10:00:00Z') => ({ type: 'user', uuid, timestamp: ts, message: { role: 'user', content: text } });
const assistant = (uuid, text, tools = []) => ({ type: 'assistant', uuid, message: { role: 'assistant', content: [{ type: 'text', text }, ...tools.map(name => ({ type: 'tool_use', name, input: {} }))] } });
const toolError = (uuid, text) => ({ type: 'user', uuid, message: { role: 'user', content: [{ type: 'tool_result', is_error: true, content: text }] } });
const boundary = (meta) => ({ type: 'system', subtype: 'compact_boundary', uuid: 'b1', timestamp: '2026-11-20T12:00:00Z', logicalParentUuid: 'a3', compactMetadata: meta });

const META = { trigger: 'auto', preTokens: 180000, postTokens: 12000, preservedMessages: { anchorUuid: 'u3', allUuids: ['u3', 'a3'] } };
const projects = path.join(tmp, 'projects', '-work-app');
fs.mkdirSync(projects, { recursive: true });
const original = path.join(projects, 'orig-session.jsonl');
fs.writeFileSync(original, jsonl([
  { type: 'file-history-snapshot' },
  user('u1', 'Set up the database: use Postgres 16, not SQLite.'),
  assistant('a1', 'Done. Created the schema with a migrations folder.', ['Bash', 'Write']),
  user('u2', 'Run the migration'),
  toolError('e2', 'ERROR: relation "users" already exists'),
  assistant('a2', 'Fixed the duplicate users migration.', ['Bash']),
  user('u2b', '<command-name>/clear</command-name>'),
  user('u3', 'Now add the login page'),
  assistant('a3', 'Working on the login page.'),
  boundary(META),
  { type: 'user', uuid: 's1', isCompactSummary: true, message: { role: 'user', content: 'This session is being continued from a previous conversation…' } },
  user('u4', 'Add password reset'),
  assistant('a4', 'Added a reset flow.'),
]));
const fork = path.join(projects, 'fork-session.jsonl');
fs.writeFileSync(fork, jsonl([
  { type: 'file-history-snapshot' },
  boundary({ ...META, precomputed: true }),
  { type: 'user', uuid: 'u3', message: { role: 'user', content: 'Now add the login page' } },
  user('u9', 'Style the login page'),
]));
const codexFile = path.join(tmp, 'rollout-2026-11-20T10-00-00-abc.jsonl');
const cx = (role, kind, text) => ({ type: 'response_item', timestamp: '2026-11-20T10:00:00Z', payload: { type: 'message', role, content: [{ type: kind, text }] } });
fs.writeFileSync(codexFile, jsonl([
  { type: 'session_meta', payload: { id: 'codex-thread-1', cwd: '/work/app' } },
  cx('user', 'input_text', '<environment_context>cwd=/work/app</environment_context>'),
  cx('user', 'input_text', 'Write a CSV parser in Rust'),
  { type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{"cmd":"cargo new"}' } },
  cx('assistant', 'output_text', 'Created the crate with a parser module.'),
  { type: 'compacted', timestamp: '2026-11-20T11:00:00Z', payload: { replacement_history: [], latest_token_usage_record: { total_tokens: 240000 } } },
  cx('user', 'input_text', 'Handle quoted fields'),
  cx('assistant', 'output_text', 'Quoted fields are handled.'),
]));

test('Claude: compaction splits the session; dropped turns exclude preserved ones and injected text', () => {
  const s = transcripts.load(original);
  assert.equal(s.host, 'claude');
  assert.equal(s.compactions, 1);
  const [dropped, live] = s.chapters;
  assert.deepEqual(dropped.turns.map(t => t.user), ['Set up the database: use Postgres 16, not SQLite.', 'Run the migration']);
  assert.deepEqual(dropped.turns[0].tools, ['Bash', 'Write']);
  assert.match(dropped.turns[1].errors[0], /already exists/);
  assert.equal(dropped.compaction.preTokens, 180000);
  assert.deepEqual(live.turns.map(t => [t.n, t.user]), [[3, 'Add password reset']]);
});

test('Claude: a forked session finds the originals in the session it came from', () => {
  const s = transcripts.load(fork);
  assert.equal(s.compactions, 1);
  assert.equal(s.chapters[0].from, original);
  assert.equal(s.chapters[0].turns[0].user, 'Set up the database: use Postgres 16, not SQLite.');
});

test('Codex: compacted entries split the rollout; environment blocks are ignored', () => {
  const s = transcripts.load(codexFile);
  assert.equal(s.host, 'codex');
  assert.equal(s.id, 'codex-thread-1');
  assert.equal(s.compactions, 1);
  assert.deepEqual(s.chapters[0].turns.map(t => t.user), ['Write a CSV parser in Rust']);
  assert.deepEqual(s.chapters[0].turns[0].tools, ['shell']);
  assert.equal(s.chapters[0].compaction.preTokens, 240000);
  assert.equal(s.chapters[1].turns[0].user, 'Handle quoted fields');
});

const call = (name, args = {}) => server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).result;
const textOf = r => r.content[0].text;

test('MCP: initialize, list tools and the card resource', () => {
  const init = server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }).result;
  assert.equal(init.protocolVersion, '2025-06-18');
  const names = server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).result.tools.map(t => t.name);
  assert.deepEqual(names, ['afterimage_overview', 'afterimage_search', 'afterimage_restore', 'afterimage_pin', 'afterimage_unpin', 'afterimage_browse', 'afterimage_card']);
  const card = server.handle({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'ui://afterimage/browser' } }).result.contents[0];
  assert.equal(card.mimeType, 'text/html;profile=mcp-app');
  assert.deepEqual(card._meta.ui.csp, {});
  assert.match(card.text, /ui\/initialize/);
  assert.equal(server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
});

test('MCP: overview, search and restore work on the dropped turns', () => {
  process.env.AFTERIMAGE_TRANSCRIPT = original;
  const overview = textOf(call('afterimage_overview'));
  assert.match(overview, /1 compaction\./);
  assert.match(overview, /#1 Set up the database/);
  const search = textOf(call('afterimage_search', { query: 'already exists' }));
  assert.match(search, /#2 \(compaction 1\)/);
  assert.match(textOf(call('afterimage_search', { query: 'kubernetes' })), /No compacted turns mention/);
  const restored = textOf(call('afterimage_restore', { turns: '1-2' }));
  assert.match(restored, /Postgres 16, not SQLite/);
  assert.match(restored, /relation "users" already exists/);
  assert.match(restored, /Tools used: Bash, Write/);
  assert.match(textOf(call('afterimage_restore', { turns: '1,99' })), /No turn 99/);
  assert.equal(call('afterimage_restore', { turns: 'abc' }).isError, true);
});

test('MCP: restore respects the size budget', () => {
  const big = path.join(projects, 'big.jsonl');
  fs.writeFileSync(big, jsonl([user('x1', 'A'.repeat(5000)), assistant('y1', 'B'.repeat(5000)), user('x2', 'C'.repeat(5000)),
    boundary({ trigger: 'manual', preTokens: 1, postTokens: 1, preservedMessages: { anchorUuid: 'none', allUuids: [] } }), user('x3', 'live')]));
  process.env.AFTERIMAGE_TRANSCRIPT = big;
  const out = textOf(call('afterimage_restore', { turns: '1-2', max_chars: 4000 }));
  assert.ok(out.length < 4800, `got ${out.length}`);
  assert.match(out, /truncated/);
});

test('MCP: pins persist per conversation and unpin removes them', () => {
  process.env.AFTERIMAGE_TRANSCRIPT = original;
  assert.match(textOf(call('afterimage_pin', { text: 'Database is Postgres 16' })), /Pinned \[1\]/);
  call('afterimage_pin', { text: 'Never commit .env' });
  assert.deepEqual(session.pins('orig-session').map(p => p.text), ['Database is Postgres 16', 'Never commit .env']);
  assert.match(textOf(call('afterimage_unpin', { id: 1 })), /Never commit \.env/);
  assert.deepEqual(session.pins('orig-session').map(p => p.id), [2]);
  const snap = call('afterimage_browse')._meta.snapshot;
  assert.equal(snap.compactions[0].turns.length, 2);
  assert.equal(snap.pins.length, 1);
});

function runHook(hostName, input) {
  const env = { ...process.env };
  delete env.AFTERIMAGE_TRANSCRIPT;
  return spawnSync(process.execPath, [path.join(root, 'hooks', 'hook.cjs'), hostName], { input: JSON.stringify(input), encoding: 'utf8', env });
}

test('Hooks: PreCompact hands pins to the compactor; SessionStart after compaction points to recovery', () => {
  const pre = runHook('claude', { hook_event_name: 'PreCompact', session_id: 'orig-session', transcript_path: original, cwd: '/work/app' });
  assert.equal(pre.status, 0);
  assert.match(pre.stdout, /Keep each one verbatim/);
  assert.match(pre.stdout, /Never commit \.env/);
  const after = runHook('claude', { hook_event_name: 'SessionStart', source: 'compact', session_id: 'orig-session', transcript_path: original });
  const out = JSON.parse(after.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(out.hookSpecificOutput.additionalContext, /summarized 2 earlier turns \(#1–#2\)/);
  assert.match(out.hookSpecificOutput.additionalContext, /afterimage_search/);
  assert.match(out.hookSpecificOutput.additionalContext, /Never commit \.env/);
  // The person sees a one-line note too.
  assert.match(out.systemMessage, /\/afterimage/);
  // A plain prompt only registers the session and says nothing.
  const prompt = runHook('codex', { hook_event_name: 'UserPromptSubmit', session_id: 'codex-thread-1', transcript_path: codexFile });
  assert.equal(prompt.stdout, '');
  // Broken input never fails the hook.
  const broken = spawnSync(process.execPath, [path.join(root, 'hooks', 'hook.cjs'), 'claude'], { input: 'not json', encoding: 'utf8' });
  assert.equal(broken.status, 0);
});

test('A conversation that never compacted can browse the most recent compacted one', () => {
  const fresh = path.join(tmp, 'projects', '-work-app', 'zz-fresh.jsonl');
  fs.writeFileSync(fresh, jsonl([user('f1', 'hello')]));
  process.env.CLAUDE_CONFIG_DIR = tmp;
  process.env.AFTERIMAGE_TRANSCRIPT = fresh;
  // Asked for this conversation only, it has nothing to show…
  assert.match(textOf(call('afterimage_overview', { conversation: 'current' })), /No compaction has happened/);
  // …so by default it shows the most recent compacted conversation, and says so.
  assert.match(textOf(call('afterimage_overview')), /most recent compacted conversation, not this one/);
  const snap = call('afterimage_browse')._meta.snapshot;
  assert.equal(snap.conversation, 'recent');
  assert.equal(snap.other, true);
  assert.ok(snap.compactions.length >= 1);
  // Restoring by number reads the same conversation the list came from.
  assert.match(textOf(call('afterimage_restore', { turns: '1' })), /Turn #1/);
  // Pins always belong to this conversation, never the other one.
  call('afterimage_pin', { text: 'only here' });
  assert.deepEqual(session.pins('zz-fresh').map(p => p.text), ['only here']);
  delete process.env.CLAUDE_CONFIG_DIR;
});

test('Session: the server finds the transcript a hook registered for the same host process', () => {
  session.register({ host: 'claude', sessionId: 'fork-session', transcript: fork, cwd: '/work/app' }, 424242);
  delete process.env.AFTERIMAGE_TRANSCRIPT;
  assert.equal(session.resolve({ pid: 424242 }), fork);
});

test('MCP: a long overview keeps the turns right before the compaction', () => {
  const long = path.join(projects, 'long-session.jsonl');
  const rows = [{ type: 'file-history-snapshot' }];
  for (let i = 1; i <= 50; i++) rows.push(user(`lu${i}`, `Request number ${i}`), assistant(`la${i}`, `Answer ${i}`));
  rows.push({ ...boundary({ ...META, preservedMessages: undefined }), logicalParentUuid: 'la50' });
  rows.push(user('lu51', 'After the compaction'));
  fs.writeFileSync(long, jsonl(rows));
  process.env.AFTERIMAGE_TRANSCRIPT = long;
  const text = textOf(call('afterimage_overview', { conversation: 'current' }));
  assert.match(text, /50 turns summarized/);
  assert.match(text, /#1 Request number 1\n/);
  assert.match(text, /#8 Request number 8\n/);
  assert.doesNotMatch(text, /#9 Request number 9\n/);
  assert.match(text, /… 10 more, #9–#18/);
  assert.match(text, /#19 Request number 19\n/);
  assert.match(text, /#50 Request number 50\n/);
  process.env.AFTERIMAGE_TRANSCRIPT = original;
});
