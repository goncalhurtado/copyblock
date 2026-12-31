import type { CommandRunInput, On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const COMMAND = 'cd ~/code/web-app && git push origin production'
const MESSAGE = 'Hi! It is live in production.\nLet me know if anything looks off.'

const REPLY = [
  'Done, only the push is left.',
  '',
  '```cb-bash',
  'title: web-app · production · deploy',
  COMMAND,
  '```',
  '',
  '```cb-msg',
  'title: Reply to a teammate',
  MESSAGE,
  '```',
  '',
  '```bash',
  'echo not a copy block',
  '```',
].join('\n')

type Runs = { command: { run: (input: CommandRunInput) => Promise<unknown> } }

// Runs a slash command as if the person typed it at the prompt.
const run = ($: Runs, command: string, args: string) =>
  $.command.run({
    command,
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 100 },
  })

// Stands in for the engine beneath the plugin; records what reaches the clipboard.
function engine(on: On, copies: string[], locale = 'en_US.UTF-8') {
  on('settings.read', () => ({ value: {} }))
  on('env.get', () => ({ value: locale }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.copy', (_, e) => {
    copies.push(e.text)
    return { value: { isCopied: true } }
  })
}

const FINISHED = {
  answer: REPLY,
  durationMs: 1,
  isAborted: false,
  turnId: 't1',
  reason: 'answer',
} as const

test('a reply numbers its cb blocks and /cb N copies only the body', async ($, on) => {
  const copies: string[] = []
  engine(on, copies)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.complete(FINISHED)

  const two = await run($, 'cb', '2')
  expect(copies.at(-1)).toBe(MESSAGE)
  expect(JSON.stringify(two)).toContain('#2')

  await run($, 'cb', '1')
  expect(copies.at(-1)).toBe(COMMAND)

  // No number: the last block.
  await run($, 'copyblock', '')
  expect(copies.at(-1)).toBe(MESSAGE)

  // Several numbers: joined by a blank line.
  await run($, 'cb', '1 2')
  expect(copies.at(-1)).toBe(`${COMMAND}\n\n${MESSAGE}`)

  const missing = await run($, 'cb', '9')
  expect(JSON.stringify(missing)).toContain('#9')
  expect(copies.length).toBe(4)
})

test('a cb fence draws as a numbered card with its title', async ($, on) => {
  const copies: string[] = []
  engine(on, copies)
  // The engine's own code block, drawn from what the card passes down.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { source?: string }
    return <Text>{`code:${props.source ?? ''}`}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.complete(FINISHED)

  const ui = await $.ui.mount({
    plugin: 'copyblock',
    surface: 'terminal',
    viewport: { columns: 100, rows: 40 },
    component: 'CodeBlock',
    requestId: 'b1',
    props: {
      language: 'cb-bash',
      source: `title: web-app · production · deploy\n${COMMAND}\n`,
      isClosed: true,
    },
  })

  expect((await ui.find({ type: 'Text', text: /production · deploy/ }))?.text).toBe(
    'web-app · production · deploy',
  )
  expect((await ui.find({ type: 'Text', text: /^ 1 $/ }))?.text).toBe(' 1 ')
  expect((await ui.find({ type: 'Text', text: /^code:/ }))?.text).toBe(`code:${COMMAND}`)
  expect((await ui.find({ type: 'Text', text: /\/cb 1/ }))?.text).toBe('/cb 1 to copy')
  await ui.unmount()
})

// Mounts card 1 of FINISHED, drawn over a stand-in for the engine's code block.
async function mountCard($: Parameters<TestBody>[0]) {
  return $.ui.mount({
    plugin: 'copyblock',
    surface: 'terminal',
    viewport: { columns: 100, rows: 40 },
    component: 'CodeBlock',
    requestId: 'b1',
    props: {
      language: 'cb-bash',
      source: `title: web-app · production · deploy\n${COMMAND}\n`,
      isClosed: true,
    },
  })
}

test('/cb N marks the card as copied, with a count from the second copy', async ($, on) => {
  const copies: string[] = []
  engine(on, copies)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>code</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.complete(FINISHED)
  const ui = await mountCard($)

  expect(await ui.find({ type: 'Text', text: /copied/ })).toBe(undefined)

  await run($, 'cb', '1')
  expect((await ui.find({ type: 'Text', text: /copied/ }))?.text).toBe('✓ copied')
  expect(await ui.find({ type: 'Text', text: /to copy/ })).toBe(undefined)

  await run($, 'cb', '1 2')
  expect((await ui.find({ type: 'Text', text: /copied/ }))?.text).toBe('✓ copied ×2')
  await ui.unmount()
})

test('the copied mark follows the language: Spanish', async ($, on) => {
  const copies: string[] = []
  engine(on, copies, 'es_AR.UTF-8')
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>code</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.turn.complete(FINISHED)
  const ui = await mountCard($)

  expect((await ui.find({ type: 'Text', text: /\/cb 1/ }))?.text).toBe('/cb 1 para copiar')
  await run($, 'cb', '1')
  expect((await ui.find({ type: 'Text', text: /copiado/ }))?.text).toBe('✓ copiado')
  await run($, 'cb', '1')
  expect((await ui.find({ type: 'Text', text: /copiado/ }))?.text).toBe('✓ copiado ×2')
  await ui.unmount()
})

type Harness = Parameters<TestBody>
const LONG = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n')

// Draws what the card passes down as `code:<source>`.
function codeBelow(on: On) {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { source?: string }
    return <Text>{`code:${props.source ?? ''}`}</Text>
  })
}

const mountSource = ($: Harness[0], language: string, source: string) =>
  $.ui.mount({
    plugin: 'copyblock',
    surface: 'terminal',
    viewport: { columns: 100, rows: 40 },
    component: 'CodeBlock',
    requestId: 'b1',
    props: { language, source, isClosed: true },
  })

const finish = ($: Harness[0], answer: string) =>
  $.turn.complete({ ...FINISHED, answer })

test('a tall card collapses; /cb open and close toggle it; /cb copies it whole', async ($, on) => {
  const copies: string[] = []
  engine(on, copies)
  codeBelow(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await finish($, `\`\`\`cb-msg\n${LONG}\n\`\`\``)
  const ui = await mountSource($, 'cb-msg', LONG)
  const code = async () => (await ui.find({ type: 'Text', text: /^code:/ }))?.text
  const eight = LONG.split('\n').slice(0, 8).join('\n')

  expect(await code()).toBe(`code:${eight}`)
  expect((await ui.find({ type: 'Text', text: /cb open/ }))?.text).toBe(
    '… +22 lines · /cb open 1',
  )
  expect((await ui.find({ type: 'Text', text: /to copy/ }))?.text).toBe('/cb 1 to copy')
  // No title: the kind stands in.
  expect((await ui.find({ type: 'Text', text: /^msg$/ }))?.text).toBe('msg')
  await run($, 'cb', '1')
  expect(copies.at(-1)).toBe(LONG)

  await run($, 'cb', 'open 1')
  expect(await code()).toBe(`code:${LONG}`)
  expect(await ui.find({ type: 'Text', text: /cb open/ })).toBe(undefined)
  await run($, 'cb', '1')
  expect(copies.at(-1)).toBe(LONG)

  await run($, 'cb', 'close 1')
  expect(await code()).toBe(`code:${eight}`)
  expect(copies.length).toBe(2)
  await ui.unmount()
})

test('one long line counts as the rows it wraps to', async ($, on) => {
  engine(on, [])
  codeBelow(on)
  // 100 columns leave 94 to the body: 10 rows.
  const line = 'x'.repeat(940)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await finish($, `\`\`\`cb-msg\n${line}\n\`\`\``)
  const ui = await mountSource($, 'cb-msg', line)
  expect((await ui.find({ type: 'Text', text: /cb open/ }))?.text).toBe(
    '… +2 lines · /cb open 1',
  )
  await ui.unmount()
})

test('maxLines 0 never collapses', { options: { maxLines: 0 } }, async ($, on) => {
  engine(on, [])
  codeBelow(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await finish($, `\`\`\`cb-msg\n${LONG}\n\`\`\``)
  const ui = await mountSource($, 'cb-msg', LONG)
  expect((await ui.find({ type: 'Text', text: /^code:/ }))?.text).toBe(`code:${LONG}`)
  await ui.unmount()
})

test('a card is found despite trailing blanks, CRLF and indentation', async ($, on) => {
  const copies: string[] = []
  engine(on, copies)
  codeBelow(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await finish(
    $,
    '1. Run this:\r\n\r\n   ```cb-bash\r\n   echo one  \r\n     echo two\r\n   ```\r\n',
  )
  const ui = await mountSource($, 'cb-bash', 'echo one\n  echo two\n')
  expect((await ui.find({ type: 'Text', text: /to copy/ }))?.text).toBe('/cb 1 to copy')
  await run($, 'cb', '1')
  expect(copies.at(-1)).toBe('echo one  \n  echo two')
  await ui.unmount()
})

test('a cb fence shown inside another fence is not numbered', async ($, on) => {
  engine(on, [])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await finish($, '````markdown\n```cb\nexample\n```\n````')
  expect(JSON.stringify(await run($, 'cb', 'list'))).toContain('No copyable blocks')
})

test('an unnumbered card points to /cb list and shows its whole body', async ($, on) => {
  engine(on, [])
  codeBelow(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await mountSource($, 'cb-msg', LONG)
  expect((await ui.find({ type: 'Text', text: /cb list/ }))?.text).toBe(
    '/cb list to see the blocks',
  )
  expect((await ui.find({ type: 'Text', text: /^code:/ }))?.text).toBe(`code:${LONG}`)
  await ui.unmount()
})

test('a message before a tool call is numbered as its fence closes', async ($, on) => {
  const copies: string[] = []
  engine(on, copies)
  const pieces = ['Copy:\n``', '`cb-msg\nhel', 'lo\n```\n', 'Now I check.\n```cb\nlast\n```']
  on('turn.step', async function* (_, e) {
    for (const text of pieces) {
      yield { kind: 'text' as const, index: 0, text }
    }
    return {
      turnId: e.turnId,
      index: e.index,
      answer: pieces.join(''),
      toolUses: [],
      stopReason: 'tool_use' as const,
      usage: null,
    }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const seen: string[] = []
  const step = { turnId: 't1', index: 0, model: 'm', messageCount: 1 }
  for await (const chunk of $.turn.step(step)) {
    if (chunk.kind === 'text') {
      seen.push(chunk.text)
    }
    // The fourth piece is out, the reply is not over: card 1 has its number.
    if (seen.length === 4 && copies.length === 0) {
      await run($, 'cb', '1')
    }
  }
  expect(seen).toEqual(pieces)
  expect(copies).toEqual(['hello'])
  await run($, 'cb', '2')
  expect(copies.at(-1)).toBe('last')

  // The final answer repeating a block does not number it again.
  await finish($, '```cb\nlast\n```')
  expect(JSON.stringify(await run($, 'cb', '3'))).toContain('no block #3')

  // A subagent's messages are not numbered.
  pieces.splice(0, pieces.length, '```cb\nfrom an agent\n```\n')
  for await (const _ of $.turn.step({ ...step, agentId: 'a1' })) {
    // drain
  }
  expect(JSON.stringify(await run($, 'cb', '3'))).toContain('no block #3')
})
