#!/usr/bin/env node
'use strict';
// Afterimage hooks for Claude Code and Codex. Usage: hook.cjs <claude|codex>
// - every prompt / session start: note which transcript this host process is on
// - before compaction: hand pinned items to the compactor as must-keep notes
// - after compaction: re-add the pins and tell the model the originals are recoverable
// A hook must never block or break the chat, so every failure is swallowed.

const path = require('node:path');
const server = path.join(__dirname, '..', 'server');
const session = require(path.join(server, 'session.cjs'));
const transcripts = require(path.join(server, 'transcripts.cjs'));

const host = process.argv[2] === 'codex' ? 'codex' : 'claude';

function readStdin() {
  try { return JSON.parse(require('node:fs').readFileSync(0, 'utf8') || '{}'); } catch { return {}; }
}

function pinsBlock(pins) {
  return pins.map(p => `- [${p.id}] ${p.text}`).join('\n');
}

function main() {
  const input = readStdin();
  const event = input.hook_event_name;
  const transcript = input.transcript_path;
  const sessionId = input.session_id || (transcript && path.basename(transcript, '.jsonl'));
  if (transcript) session.register({ host, sessionId, transcript, cwd: input.cwd });

  const id = (() => { try { return transcript ? transcripts.load(transcript).id : sessionId; } catch { return sessionId; } });

  if (event === 'PreCompact') {
    const pins = session.pins(id());
    if (pins.length) {
      process.stdout.write('The user pinned these items with Afterimage. Keep each one verbatim in the summary:\n' + pinsBlock(pins) + '\n');
    }
    return;
  }

  if (event === 'SessionStart' && input.source === 'compact' && transcript) {
    const s = transcripts.load(transcript);
    const pins = session.pins(s.id);
    const last = s.chapters.filter(c => c.compaction).pop();
    const parts = [];
    if (last && last.turns.length) {
      parts.push(`Afterimage: compaction just summarized ${last.turns.length} earlier turns (#${last.turns[0].n}–#${last.turns[last.turns.length - 1].n}). ` +
        'Their original text is still on disk. If the user refers to something from before, or the summary lacks a detail you need, ' +
        'use afterimage_search and afterimage_restore instead of guessing.');
    }
    if (pins.length) parts.push('Pinned by the user (keep honoring these):\n' + pinsBlock(pins));
    if (parts.length) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: parts.join('\n\n') } }));
    }
  }
}

try { main(); } catch { /* never get in the way of the conversation */ }
