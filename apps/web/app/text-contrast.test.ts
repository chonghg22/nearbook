import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import resolveConfig from 'tailwindcss/resolveConfig'
import { expect, it } from 'vitest'
import config from '../tailwind.config'

// 화면을 띄우지 않고 className에 적힌 색만 본다. 배경이 다른 요소에 있으면 페이지 배경(canvas)으로 계산한다.
// 기준: 글자 4.5:1, 크기만 정한 아이콘 3:1 (WCAG 2.1 AA).
type Rgb = [number, number, number]
const palette = resolveConfig(config).theme.colors as unknown as Record<string, string | Record<string, string>>
const variants = ['', 'hover:', 'focus:', 'active:', 'group-hover:']
// 어두운 배경 위에서만 쓰는 밝은 글자. 불투명한 배경이 같은 className에 있을 때만 계산한다.
const lightText = new Set(['white', 'primary-50', 'primary-100', 'primary-foreground', 'slate-200'])

function color(name: string, under: Rgb): Rgb | undefined {
  const [key = '', alpha] = name.split('/')
  const dash = key.lastIndexOf('-')
  const direct = palette[key]
  const group = dash > 0 ? palette[key.slice(0, dash)] : undefined
  const hex = typeof direct === 'string' ? direct : direct?.DEFAULT ?? (typeof group === 'object' ? group[key.slice(dash + 1)] : undefined)
  if (!hex?.startsWith('#')) return undefined
  const full = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1)
  const opacity = alpha === undefined ? 1 : Number(alpha) / 100
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) * opacity + under[i / 2]! * (1 - opacity)) as Rgb
}
function luminance(rgb: Rgb) {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: Rgb, b: Rgb) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number]
  return (high + 0.05) / (low + 0.05)
}
const white: Rgb = [255, 255, 255]
const canvas = color('canvas', white)!

/** 글자 색이 기준에 못 미치는 className 조각의 설명을 돌려준다. */
export function lowContrast(classes: string): string[] {
  const names = classes.split(/\s+/)
  // 누를 수 없는 항목은 기준에서 빠진다.
  if (names.includes('cursor-not-allowed')) return []
  const icon = names.some((n) => /^w-[\d.]+$/.test(n)) && !names.some((n) => /^(font-|text-(\[|2?xs|sm|base|lg|\d?xl))/.test(n))
  const last = (prefix: string, under: Rgb) => {
    for (const name of [...names].reverse()) {
      if (!name.startsWith(prefix)) continue
      const value = name.slice(prefix.length)
      const rgb = color(value, under)
      if (rgb) return { value, rgb }
    }
    return undefined
  }
  const found: string[] = []
  for (const variant of variants) {
    if (variant && !names.some((n) => n.startsWith(`${variant}text-`) || n.startsWith(`${variant}bg-`))) continue
    const bg = last(`${variant}bg-`, white) ?? last('bg-', white)
    const under = bg?.rgb ?? canvas
    const text = last(`${variant}text-`, under) ?? last('text-', under)
    const translucent = Number(bg?.value.split('/')[1] ?? 100) < 50
    if (!text || ((!bg || translucent) && lightText.has(text.value.split('/')[0]!))) continue
    const ratio = contrast(text.rgb, under)
    if (ratio < (icon ? 3 : 4.5)) found.push(`${variant}text-${text.value} on ${bg?.value ?? 'canvas'} = ${ratio.toFixed(2)}`)
  }
  return found
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [path] : []
  })
}

it('detects colors below the contrast minimum', () => {
  expect(lowContrast('text-xs text-gray-400')).toHaveLength(1)
  expect(lowContrast('bg-gray-100 text-gray-500')).toHaveLength(1)
  expect(lowContrast('bg-primary text-white hover:bg-primary-400')).toHaveLength(1)
  expect(lowContrast('text-xs text-gray-500')).toEqual([])
})

it('keeps text colors readable in every component', () => {
  const root = join(__dirname, '..')
  const problems = ['app', 'components'].flatMap((dir) => sources(join(root, dir))).flatMap((file) => {
    const code = readFileSync(file, 'utf8')
    // 한 줄 안의 문자열과, 여러 줄에 걸친 className.
    const literals = [...code.matchAll(/(["'`])((?:(?!\1)[^\n])*)\1/g), ...code.matchAll(/(className=)"([^"]*\n[^"]*)"/g),
      ...code.matchAll(/(className=)\{`([^`]*\n[^`]*)`\}/g)]
    return literals.flatMap((match) => {
      // 누를 수 없는 메뉴와 "준비 중" 같은 이유 글은 기준에서 빠진다.
      if (/aria-disabled="true"|\.disabledReason/.test(code.slice(match.index - 60, match.index + match[0].length + 40))) return []
      const base = match[2]!.replace(/\$\{[^}]*\}/g, ' ')
      const branches = [...match[2]!.matchAll(/\$\{([^}]*)\}/g)].flatMap((part) => [...part[1]!.matchAll(/'([^']*)'/g)].map((item) => `${base} ${item[1]}`))
      return [...new Set([base, ...branches].flatMap(lowContrast))].map((problem) =>
        `${file.slice(root.length + 1)}:${code.slice(0, match.index).split('\n').length} ${problem}`)
    })
  })
  expect(problems).toEqual([])
})

it('keeps shared text colors readable on every page background', () => {
  for (const [text, backgrounds] of Object.entries({
    'muted-foreground': ['white', 'canvas', 'canvas-subtle', 'canvas-muted', 'gray-50'],
    'subtle-foreground': ['white', 'canvas', 'gray-50'],
    'gray-500': ['white', 'canvas', 'gray-50'],
  })) for (const background of backgrounds) {
    const under = color(background, white)!
    expect(contrast(color(text, under)!, under), `${text} on ${background}`).toBeGreaterThanOrEqual(4.5)
  }
  // 입력칸 테두리와 검색 버튼의 흰 아이콘은 3:1.
  for (const background of ['white', 'canvas', 'gray-50']) {
    expect(contrast(color('control', white)!, color(background, white)!), background).toBeGreaterThanOrEqual(3)
  }
  expect(contrast(white, color('primary-550', white)!)).toBeGreaterThanOrEqual(3)
})
