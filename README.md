<div align="center">

# Afterimage

**See what compaction summarized away. Search it. Bring it back.**

For Claude Code and Codex · Free and open source · No network

[Website & demo](https://lucasyanzy.github.io/afterimage/) · [中文说明](README.zh-CN.md) · [Install](#install)

<img src="docs/og.png" width="760" alt="Afterimage: see and restore what compaction dropped">

</div>

When a conversation gets long, Claude Code and Codex compact it: earlier turns are replaced by a summary. The summary keeps the gist and drops the details: the exact command, the error text, the code you rejected, the decision you made three hours ago. There is no built-in way to see what was dropped or get it back.

People keep asking for one: [claude-code #27242](https://github.com/anthropics/claude-code/issues/27242) "No working mechanism to review previous context after compaction", [#17428](https://github.com/anthropics/claude-code/issues/17428) "Enhanced /compact with … selective restoration", and [codex #4106](https://github.com/openai/codex/issues/4106) "Control over auto-compaction".

The good news: **both apps keep the original turns on disk**. Afterimage finds them and gives you a way back.

## What it does

- **See every compaction.** When it happened, how many tokens before and after, and a numbered list of the turns it summarized.
- **Search what was dropped.** "What was that migration error before compaction?" Afterimage searches the original user messages, replies, errors and tool calls.
- **Restore the originals.** Bring chosen turns back into the conversation word for word, so the model works from the real text instead of the summary.
- **Pin what must survive.** "Pin: the database is Postgres 16." Pins go to the compactor as must-keep notes and are re-added after every compaction.
- **Browse in a card.** In the Claude desktop app, a card lists dropped turns by compaction, filters as you type, and restores the ones you tick.
- **A heads-up after compacting.** Right after a compaction, the model is told how many turns were summarized and that it can search and restore them instead of guessing.

Just ask in plain words: *"What did compaction drop?"*, *"Find the error from before compaction and bring it back"*, *"Pin: never commit .env"*, *"Browse the compacted turns"*.

## Install

Needs Node.js 18 or newer.

### Claude Code (desktop app or terminal)

```bash
claude plugin marketplace add LucasYanzy/afterimage
```

```bash
claude plugin install afterimage@afterimage
```

Open a new session and type `/afterimage`. It lists what compaction dropped (from this conversation, or your most recent compacted one), `/afterimage 12-15` restores turns and `/afterimage <words>` searches.

### Codex

```bash
git clone https://github.com/LucasYanzy/afterimage.git && codex plugin marketplace add "$PWD/afterimage"
```

Then install **Afterimage** from Codex → Plugins and ask "What did compaction drop from this conversation?"

## How it works

- **Claude Code** writes each session to `~/.claude/projects/…/<session>.jsonl`. A compaction adds a boundary record; the messages before it stay in the file. Afterimage splits the file at each boundary. A session that was forked or resumed after compacting starts with only the summary, so Afterimage finds the session it came from (same compaction metadata) and reads the originals there.
- **Codex** writes `~/.codex/sessions/…/rollout-*.jsonl` and marks each compaction with a `compacted` entry; earlier messages stay in the file too.
- **Restoring** is an MCP tool: what it returns becomes part of the conversation's context.
- **Pinning** uses the `PreCompact` hook (Claude Code passes its output to the compactor as instructions) and re-adds pins when the session restarts after compacting.
- A hook notes which transcript the current session is on, so the tools always read the right conversation.

## Privacy

Afterimage only reads the transcripts your apps already keep on your machine. It never edits them, makes no network requests, calls no model and needs no API key. Pins live in `~/.afterimage/pins`.

## Limits

- It can only restore what the app kept on disk. If you deleted a session file, those turns are gone.
- Restores are capped at about 30,000 characters per call; restore a few turns at a time.
- Codex hook support varies by version; if pins aren't kept through a Codex compaction, they are still re-added afterwards.

## Development

```bash
node --test tests/afterimage.test.cjs
claude plugin validate plugin
```

## License

MIT. Afterimage is an independent project and is not affiliated with Anthropic or OpenAI.
