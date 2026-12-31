import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Block } from '../types'

// Every copyable block of the session, numbered in order. Change the shape tag
// when an older stored Block would no longer read right: it declines what an
// earlier version stored. A new optional field does not need it.
const blocks = atom({ plugin: 'copyblock', key: 'blocks' } as const, [], {
  shape: 'blocks-2',
})

type Lang = 'es' | 'en'

const TEXT = {
  es: {
    copied: (ns: string, lines: number) =>
      `✓ Copiado ${ns} (${lines} ${lines === 1 ? 'línea' : 'líneas'})`,
    notCopied: (reason: string) => `✗ No se pudo copiar: ${reason}`,
    none: 'Todavía no hay bloques para copiar en esta sesión.',
    missing: (ns: string) => `No existe el bloque ${ns}.`,
    usage:
      'Uso: /cb N  ·  /cb 2 3  ·  /cb (el último)  ·  /cb list  ·  /cb open N  ·  /cb close N',
    hint: (n: string) => `/cb ${n} para copiar`,
    copiedMark: (times: number) => (times > 1 ? `✓ copiado ×${times}` : '✓ copiado'),
    unnumbered: '/cb list para ver los bloques',
    more: (rows: number, n: string) =>
      `… +${rows} ${rows === 1 ? 'línea' : 'líneas'} · /cb open ${n}`,
    less: (n: string) => `/cb close ${n} para contraer`,
    opened: (ns: string) => `Expandido ${ns}`,
    closed: (ns: string) => `Contraído ${ns}`,
    listHead: 'Bloques de esta sesión:',
    untitled: '(sin título)',
    description: 'Copiar un bloque numerado: /cb N, /cb 2 3, /cb list, /cb open N',
  },
  en: {
    copied: (ns: string, lines: number) =>
      `✓ Copied ${ns} (${lines} ${lines === 1 ? 'line' : 'lines'})`,
    notCopied: (reason: string) => `✗ Could not copy: ${reason}`,
    none: 'No copyable blocks in this session yet.',
    missing: (ns: string) => `There is no block ${ns}.`,
    usage:
      'Usage: /cb N  ·  /cb 2 3  ·  /cb (the last one)  ·  /cb list  ·  /cb open N  ·  /cb close N',
    hint: (n: string) => `/cb ${n} to copy`,
    copiedMark: (times: number) => (times > 1 ? `✓ copied ×${times}` : '✓ copied'),
    unnumbered: '/cb list to see the blocks',
    more: (rows: number, n: string) =>
      `… +${rows} ${rows === 1 ? 'line' : 'lines'} · /cb open ${n}`,
    less: (n: string) => `/cb close ${n} to collapse`,
    opened: (ns: string) => `Expanded ${ns}`,
    closed: (ns: string) => `Collapsed ${ns}`,
    listHead: 'Blocks in this session:',
    untitled: '(untitled)',
    description: 'Copy a numbered block: /cb N, /cb 2 3, /cb list, /cb open N',
  },
} as const

// What the model reads: how to mark what the person will paste somewhere else.
const INSTRUCTIONS = `# Copyable blocks (copyblock plugin)

The user can copy any block you mark here with /cb N, exactly, without selecting text in the terminal. Mark a block when:
- the user asks for something to copy and paste (a message, a query, a link, a text, a snippet), or
- your reply contains something the user will paste somewhere else: a message to send to someone (Slack, email, a PR or ticket comment), a SQL query for a database console, a link for a ticket or a document, env variables for a dashboard, a config snippet, a command they will run in another terminal.

Put each such item in its own fenced block whose info string is \`cb\` or \`cb-<kind>\` (cb-sql, cb-msg, cb-env, cb-json, cb-bash...; plain \`cb\` for a link or any other text). The first line inside the block may be \`title: <short title>\`, saying what it is and where it goes (for example \`title: orders · production console · read-only\`). That line is shown as the card's title and is never copied.

Rules:
- One item per block. Two messages for two different people are two blocks.
- Inside the block, only what gets pasted: no comments, explanations, prompts ($) or placeholders the user would have to delete.
- Write the title in the language you are replying in.
- The plugin numbers the blocks and the user copies one with /cb N. Do not number them yourself or tell the user which number a block gets.
- Use normal fenced blocks (with a real language) for code you are only showing, not handing over.

Example:
\`\`\`cb-msg
title: Reply to the team · #deploys
The fix is live. Orders stuck since 14:00 are processing again; I'll keep an eye on it for the next hour.
\`\`\`

\`\`\`cb-sql
title: orders · production console · read-only
SELECT id, status, created_at FROM orders WHERE status = 'stuck' ORDER BY created_at DESC LIMIT 50;
\`\`\``

const isCopyLang = (language: string) => /^cb(-|$)/.test(language)

// The block's source minus the optional title line: exactly what gets copied.
function splitBody(source: string): { title: string; text: string } {
  const lines = source.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n')
  const head = /^title:\s*(.*)$/i.exec(lines[0] ?? '')
  if (head) {
    return { title: (head[1] ?? '').trim(), text: lines.slice(1).join('\n') }
  }

  return { title: '', text: lines.join('\n') }
}

type Parsed = Pick<Block, 'kind' | 'title' | 'text'>

// Every closed ```cb fence of a reply, in order. Reads fences as Markdown does:
// one may be indented (in a list), or longer than three marks, and a cb fence
// shown inside another fence is that fence's text, not a card.
function parseAnswer(answer: string): Parsed[] {
  const found: Parsed[] = []
  let open: { mark: string; indent: number; language: string; body: string[] } | undefined

  for (const line of answer.replace(/\r\n/g, '\n').split('\n')) {
    if (open === undefined) {
      const m = /^(\s*(?:(?:[-*+]|\d+[.)])\s+)?)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/.exec(line)
      if (m) {
        open = {
          mark: m[2]!,
          indent: m[1]!.length,
          language: m[3]!.toLowerCase(),
          body: [],
        }
      }
      continue
    }

    const end = line.trim()
    const isEnd =
      end.length >= open.mark.length && end === open.mark[0]!.repeat(end.length)
    if (!isEnd) {
      const lead = line.length - line.trimStart().length
      open.body.push(line.slice(Math.min(lead, open.indent)))
      continue
    }
    if (isCopyLang(open.language)) {
      found.push({ kind: open.language.slice(3), ...splitBody(open.body.join('\n')) })
    }
    open = undefined
  }

  return found
}

// What a card and its stored block are matched by: the text without the
// trailing blanks that the Markdown renderer may drop.
const matchKey = (text: string) =>
  text
    .split('\n')
    .map(line => line.trimEnd())
    .join('\n')
    .trimEnd()

// Give each new block the session's next number; a known body keeps its own.
async function number($: EngineInterface, fresh: Parsed[]) {
  if (fresh.length === 0) {
    return
  }
  await update($, blocks, list => {
    const out = [...(list ?? [])]
    const known = new Set(out.map(b => matchKey(b.text)))
    for (const block of fresh) {
      const key = matchKey(block.text)
      if (!known.has(key)) {
        known.add(key)
        out.push({ n: (out.at(-1)?.n ?? 0) + 1, ...block, copies: 0 })
      }
    }

    return out.slice(-200)
  })
}

// The first `max` rows of a text as drawn `width` cells wide, and how many rows
// are left out. A long line counts as the rows it wraps to.
function collapse(text: string, max: number, width: number) {
  const shown: string[] = []
  let rows = 0
  for (const line of text.split('\n')) {
    const chars = [...line]
    const tall = Math.max(1, Math.ceil(chars.length / width))
    const room = max - rows
    if (room >= tall) {
      shown.push(line)
    } else if (room > 0) {
      shown.push(chars.slice(0, room * width).join(''))
    }
    rows += tall
  }

  return { shown: shown.join('\n'), hidden: Math.max(0, rows - max) }
}

// Which language the fence's content is highlighted as.
function highlight(kind: string): string {
  if (kind === '' || kind === 'msg' || kind === 'txt') {
    return 'text'
  }
  if (kind === 'env') {
    return 'bash'
  }

  return kind
}

let lang: Lang = 'es'

// Rows a card shows before it collapses; 0 never collapses.
const DEFAULT_MAX_LINES = 8
let maxLines = DEFAULT_MAX_LINES

// Cells of a terminal row the card's body does not get: borders, padding and
// the transcript's own indent.
const CARD_MARGIN = 6

// /cb and /copyblock: copy numbered blocks, list them, or open and close cards.
async function copy($: EngineInterface, args: string) {
  const t = TEXT[lang]
  const list = (await read($, blocks)) ?? []
  const words = args.trim().split(/[\s,]+/).filter(Boolean)

  if (list.length === 0) {
    return { text: t.none }
  }

  if (words[0] === 'list' || words[0] === 'ls') {
    const rows = list
      .slice(-20)
      .map(b => {
        const first = b.text.split('\n')[0] ?? ''
        const cut = first.length > 60 ? `${first.slice(0, 59)}…` : first
        return `  ${String(b.n).padStart(3)}  ${b.title || b.kind || t.untitled}  —  ${cut}`
      })
    return { text: [t.listHead, ...rows].join('\n') }
  }

  const verb = words[0] === 'open' || words[0] === 'close' ? words.shift() : undefined
  const wanted = words.length === 0 ? [list.at(-1)!.n] : words.map(Number)
  if (wanted.some(n => !Number.isInteger(n))) {
    return { text: t.usage }
  }

  const picked = wanted.map(n => list.find(b => b.n === n))
  const lost = wanted.filter((_, i) => picked[i] === undefined)
  if (lost.length > 0) {
    return { text: t.missing(lost.map(n => `#${n}`).join(', ')) }
  }

  const ns = wanted.map(n => `#${n}`).join(' + ')
  if (verb !== undefined) {
    const isExpanded = verb === 'open'
    await update($, blocks, current =>
      (current ?? []).map(b => (wanted.includes(b.n) ? { ...b, isExpanded } : b)),
    )
    return { text: isExpanded ? t.opened(ns) : t.closed(ns) }
  }

  const text = picked.map(b => b!.text).join('\n\n')
  const done = await $.ui.copy({ text })

  // Mark the copied cards: each one that reads the list draws again.
  if (done.isCopied) {
    await update($, blocks, current =>
      (current ?? []).map(b =>
        wanted.includes(b.n) ? { ...b, copies: (b.copies ?? 0) + 1 } : b,
      ),
    )
  }

  return done.isCopied
    ? { text: t.copied(ns, text.split('\n').length) }
    : { text: t.notCopied(done.reason) }
}

export const register: Register = (on, options) => {
  lang = options.language === 'en' ? 'en' : 'es'
  const max = options.maxLines
  maxLines =
    typeof max === 'number' && max >= 0 ? Math.floor(max) : DEFAULT_MAX_LINES

  on('session.start', async ($, e, next) => {
    if (options.language === 'auto' || options.language === undefined) {
      const setting = await $.settings
        .read({ key: 'language' })
        .catch(() => undefined)
      const env = (await $.env.get('LANG').catch(() => undefined)) ?? ''
      const said = typeof setting === 'string' ? setting.toLowerCase() : ''
      const isSpanish = said
        ? said.startsWith('es') || said.startsWith('span')
        : env.toLowerCase().startsWith('es')
      lang = isSpanish ? 'es' : 'en'
    }

    await $.command.register({ name: 'cb', description: TEXT[lang].description })
    await $.command.register({
      name: 'copyblock',
      description: TEXT[lang].description,
    })

    return next(e)
  })

  // Teach the model the format, last in the system prompt.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)

    return {
      ...composed,
      sections: [
        ...composed.sections,
        { id: 'copyblock:instructions', text: INSTRUCTIONS, scope: 'session' },
      ],
    }
  })

  // Number each block of the main loop as its fence closes, in every message of
  // the turn: also those before a tool call, which turn.complete never carries.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) {
      return yield* next(e)
    }

    const stream = next(e)
    const texts = new Map<number, string>()
    let step = await stream.next()
    while (!step.done) {
      const chunk = step.value
      yield chunk
      if (chunk.kind === 'text') {
        const before = texts.get(chunk.index) ?? ''
        const text = before + chunk.text
        texts.set(chunk.index, text)
        // Only whole lines count, and only a line with a fence can close one.
        const from = before.lastIndexOf('\n') + 1
        const to = text.lastIndexOf('\n') + 1
        if (to > from && /`{3}|~{3}/.test(text.slice(from, to))) {
          await number($, parseAnswer(text.slice(0, to))).catch(() => undefined)
        }
      }
      step = await stream.next()
    }

    // The last fence may end the reply with no newline after it.
    for (const text of texts.values()) {
      await number($, parseAnswer(text)).catch(() => undefined)
    }

    return step.value
  })

  // The final answer again: another plugin may have rewritten it on its way.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined && e.answer) {
      await number($, parseAnswer(e.answer))
    }

    return next(e)
  })

  on('command.run', { command: 'cb' }, ($, e) =>
    copy($, e.args).catch(err => ({ text: TEXT[lang].notCopied(String(err)) })),
  )
  on('command.run', { command: 'copyblock' }, ($, e) =>
    copy($, e.args).catch(err => ({ text: TEXT[lang].notCopied(String(err)) })),
  )

  // Draw each ```cb fence as a card: number, title, `--- copyblock`, highlighted body.
  on('ui.render', { component: 'CodeBlock' }, async ($, e, next) => {
    if (!isCopyLang(e.props.language) || !e.props.isClosed) {
      return next(e)
    }

    const t = TEXT[lang]
    const kind = e.props.language.slice(3)
    const { title, text } = splitBody(e.props.source)
    const list = (await read($, blocks)) ?? []
    const key = matchKey(text)
    const block = list.find(b => matchKey(b.text) === key)
    const n = block ? String(block.n) : '·'
    const copies = block?.copies ?? 0
    const color = copies > 0 ? 'green' : 'cyan'

    const heading = title || kind || t.untitled

    // An unnumbered card has no /cb open, so it always shows its whole body.
    const width = Math.max(1, (e.viewport?.columns ?? Infinity) - CARD_MARGIN)
    const cut =
      block && maxLines > 0 ? collapse(text, maxLines, width) : { shown: text, hidden: 0 }
    const isCollapsed = cut.hidden > 0 && !block?.isExpanded

    const { Box, Text } = $.ui.resolve(e)
    const body = await next({
      ...e,
      props: { ...e.props, language: highlight(kind), source: isCollapsed ? cut.shown : text },
    })

    return (
      <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
        <Box gap={1}>
          <Text backgroundColor={color} color="black" bold>
            {` ${n} `}
          </Text>
          <Text bold>{heading}</Text>
          <Text color="cyan" dimColor>
            ---
          </Text>
          <Text dimColor>copyblock</Text>
        </Box>
        {body}
        {isCollapsed && <Text dimColor>{t.more(cut.hidden, n)}</Text>}
        {cut.hidden > 0 && !isCollapsed && <Text dimColor>{t.less(n)}</Text>}
        {copies > 0 ? (
          <Text color="green">{t.copiedMark(copies)}</Text>
        ) : (
          <Text dimColor>{block ? t.hint(n) : t.unnumbered}</Text>
        )}
      </Box>
    )
  })
}
