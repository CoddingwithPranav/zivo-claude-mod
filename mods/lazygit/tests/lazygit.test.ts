import { expect, mock, test } from 'claude-code/testing'

type Run = { argv: readonly string[]; terminal?: boolean }

const ran = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }

for (const [where, env, isPopup] of [
  ['a floating window on the desktop', { WAYLAND_DISPLAY: 'wayland-1' }, true],
  ['the terminal without a desktop', {}, false],
] as const) {
  test(`/lg opens lazygit in ${where}, with the repo name given`, async ($, on) => {
    const runs: Run[] = []
    mock.env(on, env)
    on('process.run', (_, e) => {
      runs.push({ argv: e.argv, terminal: e.init?.terminal })
      return { value: ran }
    })
    await $.command.run({ command: 'lg', args: ' shop-web ' })
    expect(runs.length).toBe(1)
    expect(runs[0]?.argv.includes('omarchy-launch-tui')).toBe(isPopup)
    expect(runs[0]?.terminal === true).toBe(!isPopup)
    expect(runs[0]?.argv.at(-2)).toBe('shop-web')
    expect(runs[0]?.argv.at(-1)).toBe('')
  })
}

for (const [state, isOpen, path] of [
  ['open', true, '/work/shop-api/app'],
  ['closed', false, ''],
] as const) {
  test(`with the explorer ${state}, the selected path is ${path || 'not used'}`, async ($, on) => {
    const runs: Run[] = []
    mock.env(on, { WAYLAND_DISPLAY: 'wayland-1' })
    const held: Record<string, unknown> = {
      isOn: isOpen,
      tree: { shape: 'tree-1', value: { root: '/work', rows: [] } },
      cursor: { shape: 'cursor-1', value: { path: 'shop-api/app', top: 0 } },
    }
    on('state.get', { plugin: 'code-explorer' }, (_, e) => ({ value: { value: held[e.key], version: 1 } }))
    on('process.run', (_, e) => {
      runs.push({ argv: e.argv })
      return { value: ran }
    })
    await $.command.run({ command: 'lg', args: '' })
    expect(runs[0]?.argv.at(-1)).toBe(path)
  })
}
