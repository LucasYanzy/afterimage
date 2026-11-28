---
description: See and restore what compaction summarized away. /afterimage, /afterimage 12-15, /afterimage <words>
argument-hint: "[turn numbers like 12-15 | words to search]"
---

The user ran `/afterimage $ARGUMENTS`. Reply in the user's language.

- If the arguments are empty: call `afterimage_browse` once. A card may appear in the chat; whether or not it does, also give a short, readable list from the tool result: for each compaction one line (when, how many turns it summarized), then the dropped turns as a numbered list with one short line each (at most 15; say how many more). If the result says it is the user's most recent compacted conversation rather than this one, say its name first. End with one line telling the user they can reply with turn numbers (for example "找回 3-5") or words to search.
- If the arguments are turn numbers or ranges (like `12`, `12-15`, `3,7`): call `afterimage_restore` with them, then say in one sentence which turns were brought back and that their original text is now in the conversation. Don't repeat the restored text unless the user asks.
- Otherwise treat the arguments as words to search: call `afterimage_search` with them and show the matches as a short numbered list, ending with how to restore one.
