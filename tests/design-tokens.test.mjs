import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { formatShortcut } from '../src/platform.ts'
import { getAppShortcuts } from '../src/shortcuts.ts'

const TOKENS_CSS = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8')
const BASE_CSS = readFileSync(new URL('../src/styles/base.css', import.meta.url), 'utf8')

function extractVars(cssBlock) {
  const vars = {}
  for (const match of cssBlock.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[match[1]] = match[2].trim()
  }
  return vars
}

function extractRuleBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`, 'm')
  const match = css.match(regex)
  assert.ok(match, `Expected CSS block for selector "${selector}"`)
  return match[1]
}

function parseHex(hex) {
  const clean = hex.trim().replace(/^#/, '')
  assert.equal(clean.length, 6, `Expected 6-digit hex color, got "${hex}"`)
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ]
}

function relativeLuminance(hex) {
  const [r, g, b] = parseHex(hex).map((channel) => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(fgHex, bgHex) {
  const l1 = relativeLuminance(fgHex)
  const l2 = relativeLuminance(bgHex)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function parseFontPx(raw) {
  const remMatch = raw.match(/^([0-9.]+)rem$/)
  if (remMatch) return Number(remMatch[1]) * 16
  const pxMatch = raw.match(/^([0-9.]+)px$/)
  if (pxMatch) return Number(pxMatch[1])
  assert.fail(`Unexpected font size unit: ${raw}`)
}

test('Light mode design tokens satisfy WCAG AA contrast (>= 4.5:1) across text, statuses, and buttons', () => {
  const light = extractVars(extractRuleBlock(TOKENS_CSS, ':root'))

  const pairs = [
    ['--color-text-primary', '--color-surface'],
    ['--color-text-secondary', '--color-surface'],
    ['--color-text-muted', '--color-surface'],
    ['--color-text-muted', '--color-background'],
    ['--color-text-muted', '--color-surface-hover'],
    ['--color-text-muted', '--color-sidebar-bg'],
    ['--color-primary', '--color-surface'],
    ['--color-primary', '--color-primary-soft'],
    ['--color-primary-ink', '--color-primary'],
    ['--color-primary-ink', '--color-primary-hover'],
    ['--color-primary-ink', '--color-primary-active'],
    ['--color-completed', '--color-completed-soft'],
    ['--color-progress', '--color-progress-soft'],
    ['--color-overdue', '--color-overdue-soft'],
    ['--color-canceled', '--color-canceled-soft'],
    ['--color-inactive', '--color-inactive-soft'],
    ['--color-danger', '--color-danger-soft'],
    ['--color-danger-ink', '--color-danger'],
    ['--color-danger-ink', '--color-danger-hover'],
  ]

  for (const [fg, bg] of pairs) {
    const ratio = contrastRatio(light[fg], light[bg])
    assert.ok(ratio >= 4.5, `Light pair ${fg} (${light[fg]}) on ${bg} (${light[bg]}) has contrast ${ratio.toFixed(2)}:1 (< 4.5:1)`)
  }
})

test('Dark mode design tokens and all accent palettes satisfy WCAG AA contrast (>= 4.5:1)', () => {
  const light = extractVars(extractRuleBlock(TOKENS_CSS, ':root'))
  const dark = extractVars(extractRuleBlock(TOKENS_CSS, ':root.dark'))

  const darkPairs = [
    ['--color-text-primary', '--color-surface'],
    ['--color-text-secondary', '--color-surface'],
    ['--color-text-muted', '--color-surface'],
    ['--color-text-muted', '--color-surface-elevated'],
    ['--color-text-muted', '--color-surface-hover'],
    ['--color-primary', '--color-surface'],
    ['--color-primary', '--color-primary-soft'],
    ['--color-primary-ink', '--color-primary-fill'],
    ['--color-primary-ink', '--color-primary-hover'],
    ['--color-primary-ink', '--color-primary-active'],
    ['--color-completed', '--color-completed-soft'],
    ['--color-progress', '--color-progress-soft'],
    ['--color-overdue', '--color-overdue-soft'],
    ['--color-canceled', '--color-canceled-soft'],
    ['--color-inactive', '--color-inactive-soft'],
    ['--color-danger', '--color-danger-soft'],
    ['--color-danger-ink', '--color-danger-fill'],
    ['--color-danger-ink', '--color-danger-hover'],
  ]

  for (const [fg, bg] of darkPairs) {
    const ratio = contrastRatio(dark[fg], dark[bg])
    assert.ok(ratio >= 4.5, `Dark pair ${fg} (${dark[fg]}) on ${bg} (${dark[bg]}) has contrast ${ratio.toFixed(2)}:1 (< 4.5:1)`)
  }

  for (const accent of ['ocean', 'indigo', 'amber', 'plum']) {
    const lightAccent = { ...light, ...extractVars(extractRuleBlock(TOKENS_CSS, `:root[data-accent="${accent}"]`)) }
    assert.ok(
      contrastRatio(lightAccent['--color-primary-ink'], lightAccent['--color-primary']) >= 4.5,
      `Light ${accent} button contrast < 4.5:1`,
    )
    assert.ok(
      contrastRatio(lightAccent['--color-primary'], lightAccent['--color-primary-soft']) >= 4.5,
      `Light ${accent} soft badge contrast < 4.5:1`,
    )

    const darkAccent = { ...dark, ...extractVars(extractRuleBlock(TOKENS_CSS, `:root.dark[data-accent="${accent}"]`)) }
    assert.ok(
      contrastRatio(darkAccent['--color-primary-ink'], darkAccent['--color-primary-fill']) >= 4.5,
      `Dark ${accent} fill button contrast < 4.5:1`,
    )
    assert.ok(
      contrastRatio(darkAccent['--color-primary-ink'], darkAccent['--color-primary-hover']) >= 4.5,
      `Dark ${accent} hover button contrast < 4.5:1`,
    )
  }
})

test('Increased Contrast media block provides high-contrast (>= 7:1) text tokens in Light and Dark modes', () => {
  const hcMatch = TOKENS_CSS.match(/@media \(prefers-contrast: more\)\s*\{([\s\S]*?)\n\}/m)
  assert.ok(hcMatch, 'Expected @media (prefers-contrast: more) block in tokens.css')
  const hcBlock = hcMatch[1]
  const lightBase = extractVars(extractRuleBlock(TOKENS_CSS, ':root'))
  const hcLight = { ...lightBase, ...extractVars(hcBlock.match(/:root\s*\{([\s\S]*?)\}/)[1]) }
  const hcDark = { ...extractVars(extractRuleBlock(TOKENS_CSS, ':root.dark')), ...extractVars(hcBlock.match(/:root\.dark\s*\{([\s\S]*?)\}/)[1]) }

  for (const token of ['--color-text-primary', '--color-text-secondary', '--color-text-muted']) {
    assert.ok(
      contrastRatio(hcLight[token], hcLight['--color-surface']) >= 7.0,
      `HC Light ${token} contrast below 7:1`,
    )
    assert.ok(
      contrastRatio(hcDark[token], hcDark['--color-surface']) >= 7.0,
      `HC Dark ${token} contrast below 7:1`,
    )
  }
})

test('Typography scale maintains Apple HIG 10px minimum floor across default, sm, and lg scales', () => {
  const scales = [
    ['default', extractVars(extractRuleBlock(TOKENS_CSS, ':root'))],
    ['sm', extractVars(extractRuleBlock(TOKENS_CSS, ':root[data-font-scale="sm"]'))],
    ['lg', extractVars(extractRuleBlock(TOKENS_CSS, ':root[data-font-scale="lg"]'))],
  ]

  for (const [name, vars] of scales) {
    const fontKeys = Object.keys(vars).filter((key) => key.startsWith('--font-size-'))
    assert.ok(fontKeys.length >= 8, `Expected at least 8 font-size tokens in ${name} scale`)
    for (const key of fontKeys) {
      const px = parseFontPx(vars[key])
      assert.ok(px >= 10, `Scale "${name}" token ${key} resolved to ${px}px (< 10px floor)`)
    }
  }
})

test('Reduced motion respects OS prefers-reduced-motion unconditionally', () => {
  assert.match(BASE_CSS, /@media \(prefers-reduced-motion: reduce\)/)
  assert.doesNotMatch(BASE_CSS, /:not\(\[data-reduced-motion="off"\]\)/)
})

test('Platform shortcut formatter follows Apple modifier order on macOS and standard labels elsewhere', () => {
  assert.equal(formatShortcut('Mod+K', 'macos'), '⌘K')
  assert.equal(formatShortcut('Mod+Shift+Z', 'macos'), '⇧⌘Z')
  assert.equal(formatShortcut('Mod+Alt+S', 'macos'), '⌥⌘S')
  assert.equal(formatShortcut('Ctrl+Alt+Shift+Mod+N', 'macos'), '⌃⌥⇧⌘N')

  assert.equal(formatShortcut('Mod+K', 'linux'), 'Ctrl+K')
  assert.equal(formatShortcut('Mod+Shift+Z', 'windows'), 'Ctrl+Shift+Z')
  assert.equal(formatShortcut('Mod+Alt+S', 'linux'), 'Ctrl+Alt+S')

  const macShortcuts = getAppShortcuts('macos')
  const linuxShortcuts = getAppShortcuts('linux')
  assert.ok(macShortcuts.some((item) => item.keys.includes('⌘Z')))
  assert.ok(linuxShortcuts.some((item) => item.keys.includes('Ctrl+Z')))
  assert.ok(macShortcuts.every((item) => item.keys.every((key) => !key.includes('⌘/Ctrl'))))
  assert.ok(linuxShortcuts.every((item) => item.keys.every((key) => !key.includes('⌘'))))
})
