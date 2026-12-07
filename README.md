# copyblock

**Numbered copy cards for Claude Code.** Claude marks the parts of a reply you will paste somewhere else (a SQL query for the production console, a message for a teammate, a link for a ticket) and copyblock draws each one as a titled card. `/cb 1` puts exactly that text on your clipboard: no borders, no indentation, no title.

![copyblock demo](assets/demo.gif)

## Why

Selecting text in a terminal UI is lossy. You pick up the indentation the transcript adds, long lines break where the terminal wrapped them, and anything around the block comes along too. Claude Code's built-in `/copy` copies a whole reply, or lets you pick a code block from a menu that shows only each block's first line.

It matters most for what Claude can't paste for you: a query you run in a database console, a message you send in Slack or by email, a link that goes into a ticket or a PR description, env vars for a hosting dashboard.

copyblock makes the copyable parts explicit and addressable:

- Each card has a number and a title, and keeps syntax highlighting.
- `/cb N` copies one card's body and nothing else.
- A copied card is marked as copied, so you can see what you already pasted (see [Copied cards](#copied-cards)).
- Numbers are stable for the whole session, so `/cb 3` still means the same card after later replies.

## Install

At the prompt of a terminal session:

```
/plugin install copyblock --marketplace goncalhurtado/copyblock
```

Answer `y` to add the marketplace, then pick a scope (user scope is first; press Enter).

From a shell:

```
claude plugin install copyblock --marketplace goncalhurtado/copyblock --config language=auto
```

`--config language=auto` sets the plugin's only option (see [Configuration](#configuration)). Without it the install still works, but ends with `1 userConfig option not yet set`: nothing is missing, the cards then follow your language.

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `goncalhurtado/copyblock`, then **Add plugin**.

## Usage

| Command | What it does |
| --- | --- |
| `/cb 1` | Copy card 1 |
| `/cb 2 3` | Copy cards 2 and 3, joined by a blank line |
| `/cb` | Copy the most recent card |
| `/cb list` | List the session's cards (last 20) with their titles |

`/copyblock` is an alias for `/cb`.

### Example: things Claude can't paste for you

Env vars for a hosting dashboard, a read-only query for the production console, and a message for the team: three kinds of card from one reply. `/cb 3` copies the message, `/cb 1` the env vars.

![copyblock with env vars, SQL and a Slack message](assets/demo-env-sql.gif)

### Copied cards

After `/cb N` copies a card, the card itself changes, so you can tell at a glance what you already took.

Before copying:

![Two cards, a SQL query and a team message, waiting to be copied](assets/cards-before-copy.png)

After `/cb 1` and `/cb 2`:

![The same two cards marked as copied, with green number badges](assets/cards-copied.png)

- The number badge turns from cyan to green.
- The footer changes from `/cb 2 to copy` to `✓ copied`, and counts from the second copy on: `✓ copied ×2`, `✓ copied ×3`.
- `/cb 2 3` marks both cards.

The mark appears only when the copy succeeded; a failed copy leaves the card as it was. It follows the plugin's language: `✓ copiado`, `✓ copiado ×2` in Spanish.

## Block format

The plugin adds a short section to Claude's system prompt describing the format, so you don't have to ask for it. A card is a fenced block whose info string is `cb` or `cb-<kind>`:

````markdown
```cb-sql
title: orders · production console · read-only
SELECT id, status, created_at FROM orders WHERE status = 'stuck' ORDER BY created_at DESC LIMIT 50;
```

```cb-msg
title: Reply to the team · #deploys
The fix is live. Orders stuck since 14:00 are processing again; I'll keep an eye on it for the next hour.
```

```cb
title: Link for the ticket
https://github.com/acme/shop/pull/482
```
````

- **`cb-<kind>`**: the kind picks the syntax highlighting (`cb-bash`, `cb-sql`, `cb-json`...). `cb-env` is highlighted as shell; `cb-msg`, `cb-txt` and bare `cb` as plain text.
- **`title:`**: an optional first line. It becomes the card's title and is never copied.
- **Body**: everything else, copied verbatim.

Regular fenced blocks (` ```bash `, ` ```ts `...) are left alone: they are code being shown, not handed over.

## Configuration

Run `/config` and find **copyblock → Language**:

| Value | Behavior |
| --- | --- |
| `auto` (default) | Uses Claude Code's `language` setting if present, otherwise `$LANG` |
| `en` | English |
| `es` | Spanish |

## How it works

copyblock is a Claude Code mod: a single TypeScript hooks module ([`hooks/register.tsx`](hooks/register.tsx)), with no dependencies and no build step.

| Hook | Role |
| --- | --- |
| `prompt.compose` | Appends the block-format instructions to the system prompt (session scope, after the cache boundary). |
| `turn.complete` | Parses the turn's final answer for `cb` fences and assigns session-wide numbers, stored in `$.state` (`copyblock.blocks`). Identical bodies keep their first number. |
| `ui.render` on `CodeBlock` | Draws `cb` fences as cards: a bordered box with a number badge, title and `--- copyblock`, wrapping the engine's own code block (`next()` with the title line removed and the language remapped), so highlighting is preserved. |
| `command.run` for `cb` and `copyblock` | Resolves the numbers and calls `$.ui.copy`, which writes to the clipboard through the system clipboard tool or OSC 52 and reports whether the copy succeeded. On success it counts the copy on each block, which marks its card as copied. |

Render hooks never write state (the engine forbids writes while drawing); numbering happens in `turn.complete`, the copy count in `/cb`, and the cards redraw when the state they read changes.

## Limitations

- **Numbers appear when the reply finishes.** While Claude is still writing, a card reads "numbered when the reply ends".
- **Only the turn's final message is scanned.** A `cb` fence in an intermediate message (before a tool call in the same turn) is drawn as a card but gets no number.
- **Terminal only.** The `CodeBlock` render site exists on the terminal surface; other surfaces show a normal code block.
- **Clipboard over SSH or tmux** depends on OSC 52 support in your terminal. When the copy fails, `/cb` reports the reason instead of failing silently.

Built and tested against Claude Code 2.1.337.

## Development

```
claude plugin validate .
claude plugin test .
claude --plugin-dir .
```

Tests live in [`hooks/copyblock.test.tsx`](hooks/copyblock.test.tsx): they run a reply with two cards and one regular block through the module, then check numbering, every `/cb` form, the card's drawing, and the copied mark in English and Spanish.

## Roadmap

- Theme options in `/config`: accent color, border style.
- Number cards from intermediate messages too.

## License

[MIT](LICENSE)
