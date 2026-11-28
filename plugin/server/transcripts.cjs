'use strict';
// Reads Claude Code and Codex session transcripts and splits them at each
// compaction. Both hosts keep the original messages on disk after compacting;
// they just give no way back to them. Nothing here writes or calls a model.

const fs = require('node:fs');
const path = require('node:path');

const MAX_TEXT = 40_000; // per message, so one huge paste can't swamp a restore

function readRecords(file) {
  const out = [];
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* a partly written last line */ }
  }
  return out;
}

const clip = (s, n = MAX_TEXT) => (s.length > n ? s.slice(0, n) + '…' : s);
// Text the host injects (environment, command echoes, reminders) is wrapped in tags.
const isInjected = s => /^\s*<[a-z_-]+[\s>]/i.test(s);

function detect(file, records) {
  if (records.some(r => r.type === 'session_meta' || r.type === 'response_item')) return 'codex';
  if (records.some(r => r.type === 'user' || r.type === 'assistant')) return 'claude';
  return /rollout-.*\.jsonl$/.test(file) ? 'codex' : 'claude';
}

// ---- Claude Code --------------------------------------------------------

function claudeText(content) {
  if (typeof content === 'string') return isInjected(content) ? '' : content;
  if (!Array.isArray(content)) return '';
  return content.filter(c => c && c.type === 'text' && typeof c.text === 'string' && !isInjected(c.text))
    .map(c => c.text).join('\n');
}

function claudeEvents(records) {
  const events = [];
  for (const r of records) {
    if (r.subtype === 'compact_boundary') {
      const m = r.compactMetadata || {};
      events.push({ kind: 'compact', at: r.timestamp, trigger: m.trigger, preTokens: m.preTokens, postTokens: m.postTokens,
        kept: new Set((m.preservedMessages && m.preservedMessages.allUuids) || []), meta: m });
      continue;
    }
    if (r.isSidechain || r.isMeta || r.isCompactSummary || r.isVisibleInTranscriptOnly) continue;
    const content = r.message && r.message.content;
    if (r.type === 'user') {
      const isResult = Array.isArray(content) && content.some(c => c && c.type === 'tool_result');
      if (isResult) {
        for (const c of content) {
          if (c && c.type === 'tool_result' && c.is_error) {
            const t = typeof c.content === 'string' ? c.content : claudeText(c.content);
            if (t) events.push({ kind: 'error', uuid: r.uuid, text: clip(t, 600) });
          }
        }
        continue;
      }
      const text = claudeText(content);
      if (text.trim()) events.push({ kind: 'user', uuid: r.uuid, at: r.timestamp, text: clip(text) });
    } else if (r.type === 'assistant') {
      const text = claudeText(content);
      if (text.trim()) events.push({ kind: 'assistant', uuid: r.uuid, text: clip(text) });
      if (Array.isArray(content)) {
        for (const c of content) if (c && c.type === 'tool_use') events.push({ kind: 'tool', uuid: r.uuid, name: c.name, input: c.input });
      }
    }
  }
  return events;
}

// ---- Codex --------------------------------------------------------------

function codexText(content, kind) {
  if (!Array.isArray(content)) return '';
  return content.filter(c => c && c.type === kind && typeof c.text === 'string' && !isInjected(c.text))
    .map(c => c.text).join('\n');
}

function codexEvents(records) {
  const events = [];
  for (const r of records) {
    const p = r.payload || {};
    if (r.type === 'compacted') {
      const usage = p.latest_token_usage_record || {};
      events.push({ kind: 'compact', at: r.timestamp, trigger: 'auto',
        preTokens: usage.total_tokens || usage.input_tokens, postTokens: undefined, kept: new Set(), meta: {} });
      continue;
    }
    if (r.type !== 'response_item') continue;
    if (p.type === 'message' && p.role === 'user') {
      const text = codexText(p.content, 'input_text');
      if (text.trim()) events.push({ kind: 'user', at: r.timestamp, text: clip(text) });
    } else if (p.type === 'message' && p.role === 'assistant') {
      const text = codexText(p.content, 'output_text');
      if (text.trim()) events.push({ kind: 'assistant', text: clip(text) });
    } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
      events.push({ kind: 'tool', name: p.name, input: p.arguments || p.input });
    }
  }
  return events;
}

// ---- Chapters and turns ---------------------------------------------------

// A turn is one request from the person and everything the assistant did
// for it, up to the next request.
function toTurns(events) {
  const turns = [];
  let cur = null;
  for (const e of events) {
    if (e.kind === 'user') {
      cur = { user: e.text, at: e.at, uuids: [e.uuid].filter(Boolean), assistant: [], tools: [], errors: [] };
      turns.push(cur);
    } else if (cur) {
      if (e.uuid) cur.uuids.push(e.uuid);
      if (e.kind === 'assistant') cur.assistant.push(e.text);
      else if (e.kind === 'tool') cur.tools.push(e.name);
      else if (e.kind === 'error') cur.errors.push(e.text);
    }
  }
  return turns.map(t => ({ ...t, assistant: t.assistant.join('\n\n') }));
}

/**
 * Splits a session into chapters at each compaction. Chapter k (k < last)
 * holds what compaction k replaced with a summary; the last chapter is live.
 */
function chaptersOf(events) {
  const chapters = [];
  let buffer = [];
  for (const e of events) {
    if (e.kind === 'compact') {
      const turns = toTurns(buffer).filter(t => !t.uuids.length || !t.uuids.every(u => e.kept.has(u)));
      chapters.push({ compaction: { at: e.at, trigger: e.trigger, preTokens: e.preTokens, postTokens: e.postTokens }, turns, meta: e.meta });
      buffer = [];
    } else buffer.push(e);
  }
  chapters.push({ compaction: null, turns: toTurns(buffer), meta: null });
  return chapters;
}

// A Claude session forked or resumed after compacting starts with the summary
// only; its originals live in the session it came from, which carries a
// compaction with the same metadata.
function sourceForFork(file, meta) {
  if (!meta || !meta.preservedMessages) return null;
  const anchor = meta.preservedMessages.anchorUuid;
  let dir;
  try { dir = fs.readdirSync(path.dirname(file)); } catch { return null; }
  for (const name of dir) {
    if (!name.endsWith('.jsonl')) continue;
    const other = path.join(path.dirname(file), name);
    if (other === file) continue;
    let text;
    try { text = fs.readFileSync(other, 'utf8'); } catch { continue; }
    if (!text.includes(anchor)) continue;
    const records = text.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const chapters = chaptersOf(claudeEvents(records));
    const match = chapters.find(c => c.meta && c.meta.preTokens === meta.preTokens &&
      c.meta.preservedMessages && c.meta.preservedMessages.anchorUuid === anchor && c.turns.length);
    if (match) return { file: other, turns: match.turns };
  }
  return null;
}

/** Everything Afterimage knows about one transcript. Turns are numbered from 1 across the session. */
function load(file) {
  const records = readRecords(file);
  const host = detect(file, records);
  const chapters = chaptersOf(host === 'codex' ? codexEvents(records) : claudeEvents(records));
  if (host === 'claude') {
    for (const ch of chapters) {
      if (ch.compaction && ch.turns.length === 0) {
        const source = sourceForFork(file, ch.meta);
        if (source) { ch.turns = source.turns; ch.from = source.file; }
      }
    }
  }
  let n = 0;
  for (const [index, ch] of chapters.entries()) {
    ch.index = index;
    for (const t of ch.turns) { t.n = ++n; t.chapter = index; t.dropped = Boolean(ch.compaction); }
    delete ch.meta;
  }
  const meta = records.find(r => r.type === 'session_meta');
  const id = host === 'codex' ? (meta && meta.payload && meta.payload.id) : path.basename(file, '.jsonl');
  return { host, file, id, chapters, compactions: chapters.filter(c => c.compaction).length };
}

const turnsOf = session => session.chapters.flatMap(c => c.turns);
const droppedTurns = session => session.chapters.filter(c => c.compaction).flatMap(c => c.turns);

function preview(turn, n = 110) {
  const s = turn.user.replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

module.exports = { load, readRecords, turnsOf, droppedTurns, preview, isInjected };
