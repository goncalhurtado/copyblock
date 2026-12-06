import type { CommandRunInput, On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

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
async function mountCard($: Parameters<Parameters<typeof test>[1]>[0]) {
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
