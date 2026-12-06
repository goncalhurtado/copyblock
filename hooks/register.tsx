import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Block } from '../types'

// Every copyable block of the session, numbered in order. Change the shape tag
// when Block's fields change: it declines what an earlier version stored.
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
    usage: 'Uso: /cb N  ·  /cb 2 3  ·  /cb (el último)  ·  /cb list',
    hint: (n: string) => `/cb ${n} para copiar`,
    copiedMark: (times: number) => (times > 1 ? `✓ copiado ×${times}` : '✓ copiado'),
    pending: 'se numera al terminar la respuesta',
    listHead: 'Bloques de esta sesión:',
    untitled: '(sin título)',
    description: 'Copiar un bloque numerado: /cb N, /cb 2 3, /cb list',
  },
  en: {
    copied: (ns: string, lines: number) =>
      `✓ Copied ${ns} (${lines} ${lines === 1 ? 'line' : 'lines'})`,
    notCopied: (reason: string) => `✗ Could not copy: ${reason}`,
    none: 'No copyable blocks in this session yet.',
    missing: (ns: string) => `There is no block ${ns}.`,
    usage: 'Usage: /cb N  ·  /cb 2 3  ·  /cb (the last one)  ·  /cb list',
    hint: (n: string) => `/cb ${n} to copy`,
    copiedMark: (times: number) => (times > 1 ? `✓ copied ×${times}` : '✓ copied'),
    pending: 'numbered when the reply ends',
    listHead: 'Blocks in this session:',
    untitled: '(untitled)',
    description: 'Copy a numbered block: /cb N, /cb 2 3, /cb list',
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
  const lines = source.replace(/\n+$/, '').split('\n')
  const head = /^title:\s*(.*)$/i.exec(lines[0] ?? '')
  if (head) {
    return { title: (head[1] ?? '').trim(), text: lines.slice(1).join('\n') }
  }

  return { title: '', text: lines.join('\n') }
}

// Every top-level ```cb fence of a finished reply, in order.
function parseAnswer(answer: string): Omit<Block, 'n' | 'copies'>[] {
  const found: Omit<Block, 'n' | 'copies'>[] = []
  const fence = /^```(cb(?:-[\w.+#-]*)?)[^\n]*\n([\s\S]*?)^```[ \t]*$/gm
  for (const m of answer.matchAll(fence)) {
    const kind = (m[1] ?? 'cb').slice(3)
    found.push({ kind, ...splitBody(m[2] ?? '') })
  }

  return found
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

// /cb and /copyblock: copy one or more numbered blocks, or list them.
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
        return `  ${String(b.n).padStart(3)}  ${b.title || t.untitled}  —  ${cut}`
      })
    return { text: [t.listHead, ...rows].join('\n') }
  }

  const wanted = words.length === 0 ? [list.at(-1)!.n] : words.map(Number)
  if (wanted.some(n => !Number.isInteger(n))) {
    return { text: t.usage }
  }

  const picked = wanted.map(n => list.find(b => b.n === n))
  const lost = wanted.filter((_, i) => picked[i] === undefined)
  if (lost.length > 0) {
    return { text: t.missing(lost.map(n => `#${n}`).join(', ')) }
  }

  const text = picked.map(b => b!.text).join('\n\n')
  const done = await $.ui.copy({ text })
  const ns = wanted.map(n => `#${n}`).join(' + ')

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

  // Number the blocks of each finished reply of the main loop.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined && e.answer) {
      const fresh = parseAnswer(e.answer)
      if (fresh.length > 0) {
        await update($, blocks, list => {
          const out = [...(list ?? [])]
          for (const block of fresh) {
            if (!out.some(one => one.text === block.text)) {
              const n = (out.at(-1)?.n ?? 0) + 1
              out.push({ n, ...block, copies: 0 })
            }
          }

          return out.slice(-200)
        })
      }
    }

    return next(e)
  })

  on('command.run', { command: 'cb' }, ($, e) =>
    copy($, e.args).catch(err => ({ text: TEXT[lang].notCopied(String(err)) })),
  )
  on('command.run', { command: 'copyblock' }, ($, e) =>
    copy($, e.args).catch(err => ({ text: TEXT[lang].notCopied(String(err)) })),
  )

  // Draw each ```cb fence as a card: number, title, hatch, highlighted body.
  on('ui.render', { component: 'CodeBlock' }, async ($, e, next) => {
    if (!isCopyLang(e.props.language) || !e.props.isClosed) {
      return next(e)
    }

    const t = TEXT[lang]
    const kind = e.props.language.slice(3)
    const { title, text } = splitBody(e.props.source)
    const list = (await read($, blocks)) ?? []
    const block = list.find(b => b.text === text)
    const n = block ? String(block.n) : '·'
    const label = kind || 'copy'
    const copies = block?.copies ?? 0
    const color = copies > 0 ? 'green' : 'cyan'

    const columns = e.viewport?.columns ?? 80
    const used = n.length + 2 + title.length + label.length + 12
    const hatch = '╱'.repeat(Math.max(3, Math.min(40, columns - used)))

    const { Box, Text } = $.ui.resolve(e)
    const body = await next({
      ...e,
      props: { ...e.props, language: highlight(kind), source: text },
    })

    return (
      <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
        <Box gap={1}>
          <Text backgroundColor={color} color="black" bold>
            {` ${n} `}
          </Text>
          {title !== '' && <Text bold>{title}</Text>}
          <Text color="cyan" dimColor>
            {hatch}
          </Text>
          <Text dimColor>{label}</Text>
        </Box>
        {body}
        <Box gap={1}>
          <Text color="cyan" dimColor>
            ╱╱╱
          </Text>
          {copies > 0 ? (
            <Text color="green">{t.copiedMark(copies)}</Text>
          ) : (
            <Text dimColor>{block ? t.hint(n) : t.pending}</Text>
          )}
        </Box>
      </Box>
    )
  })
}
