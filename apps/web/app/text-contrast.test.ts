import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import resolveConfig from 'tailwindcss/resolveConfig'
import ts from 'typescript'
import { expect, it } from 'vitest'
import config from '../tailwind.config'

// 화면을 띄우지 않고 className에 적힌 색만 본다. 배경이 다른 요소에 있으면 페이지 배경(canvas)으로 계산한다.
// 기준: 글자 4.5:1, 크기만 정한 아이콘과 입력칸 테두리 3:1 (WCAG 2.1 AA).
// 실제 배경이 달라 문제없는 곳은 그 줄이나 바로 윗줄에 이유를 적어 예외로 둔다. 예: // contrast-ok: 짙은 녹색 배너 위
type Rgb = [number, number, number]
const palette = resolveConfig(config).theme.colors as unknown as Record<string, string | Record<string, string>>
const variants = ['', 'hover:', 'focus:', 'active:', 'group-hover:', 'placeholder:']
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

/** 입력칸 테두리가 흰색이나 페이지 배경과 3:1이 안 되면 설명을 돌려준다. 색을 안 적으면 기본 테두리 색이다. */
function lowFieldBorder(classes: string): string[] {
  const names = classes.split(/\s+/)
  if (names.includes('sr-only') || !names.some((name) => /^border(-|$)/.test(name))) return []
  const value = names.filter((name) => name.startsWith('border-') && color(name.slice(7), white)).at(-1)?.slice(7) ?? 'border'
  const ratio = Math.min(...[white, canvas].map((under) => contrast(color(value, under)!, under)))
  return ratio < 3 ? [`field border-${value} = ${ratio.toFixed(2)}`] : []
}

/** 문자열 하나가 가질 수 있는 className들. 템플릿은 고정된 부분에 조건별 문자열을 하나씩 더한다. */
function classStrings(node: ts.Node): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text]
  if (ts.isTemplateExpression(node)) {
    const base = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(' ')
    return [base, ...node.templateSpans.flatMap((span) => classStrings(span.expression)).map((part) => `${base} ${part}`)]
  }
  const found: string[] = []
  ts.forEachChild(node, (child) => { found.push(...classStrings(child)) })
  return found
}

/** 소스 하나에서 기준에 못 미치는 색을 "줄 번호 설명"으로 돌려준다. 구문 트리를 읽으므로 주석은 보지 않는다. */
export function scan(code: string): string[] {
  const file = ts.createSourceFile('source.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lines = code.split('\n')
  const problems: string[] = []
  const report = (node: ts.Node, found: string[]) => {
    const line = file.getLineAndCharacterOfPosition(node.getStart()).line
    if ([lines[line], lines[line - 1]].some((text) => /(\/\/|\/\*)\s*contrast-ok:\s*[^\s*]/.test(text ?? ''))) return
    problems.push(...[...new Set(found)].map((problem) => `${line + 1} ${problem}`))
  }
  const attribute = (tag: ts.JsxOpeningLikeElement, name: string) =>
    tag.attributes.properties.find((item): item is ts.JsxAttribute => ts.isJsxAttribute(item) && item.name.getText() === name)
  const constants = new Map<string, ts.Node>()

  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) constants.set(node.name.getText(), node.initializer)
    // 누를 수 없는 메뉴와 "준비 중" 같은 이유 글은 기준에서 빠진다.
    if (ts.isJsxAttribute(node) && node.name.getText() === 'className') {
      const tag = node.parent.parent
      const reason = ts.isJsxElement(tag.parent) && tag.parent.children.some((child) => ts.isJsxExpression(child) && child.expression?.getText().endsWith('.disabledReason'))
      if (reason || attribute(tag, 'aria-disabled')?.initializer?.getText() === '"true"') return
    }
    if (ts.isJsxOpeningLikeElement(node) && ['input', 'select', 'textarea'].includes(node.tagName.getText())) {
      const type = attribute(node, 'type')?.initializer?.getText().slice(1, -1) ?? 'text'
      const className = attribute(node, 'className')
      if (className?.initializer && !['radio', 'checkbox', 'hidden'].includes(type)) {
        const value = ts.isJsxExpression(className.initializer) ? className.initializer.expression : className.initializer
        const source = value && ts.isIdentifier(value) ? constants.get(value.text) : value
        const classes = source ? classStrings(source) : []
        report(className, classes.length ? classes.flatMap(lowFieldBorder) : ['field className cannot be read'])
      }
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      report(node, classStrings(node).flatMap(lowContrast))
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return problems
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [path] : []
  })
}
const root = join(__dirname, '..')

it('detects colors below the contrast minimum', () => {
  expect(lowContrast('text-xs text-gray-400')).toHaveLength(1)
  expect(lowContrast('bg-gray-100 text-gray-500')).toHaveLength(1)
  expect(lowContrast('bg-primary text-white hover:bg-primary-400')).toHaveLength(1)
  expect(lowContrast('placeholder:text-gray-400')).toHaveLength(1)
  expect(lowContrast('text-xs text-gray-500')).toEqual([])
  expect(scan("const a = <p className={`text-xs ${on ? 'text-gray-400' : 'text-gray-900'}`} />")).toHaveLength(1)
})

it('detects a faint field border but leaves buttons alone', () => {
  for (const border of ['border border-gray-200', 'border border-gray-300', 'border']) {
    expect(scan(`const a = <input className="${border} px-3" />`), border).toHaveLength(1)
    expect(scan(`const c = '${border} px-3'; const a = <select className={c} />`), border).toHaveLength(1)
    expect(scan(`const a = <button className="${border} px-3" />`), border).toEqual([])
  }
  expect(scan('const a = <textarea className="border border-control focus:border-primary" />')).toEqual([])
})

it('ignores comments and exceptions that give a reason', () => {
  expect(scan("// 'text-gray-400'\nconst a = <p>{/* <b className=\"text-gray-400\" /> */}</p>")).toEqual([])
  expect(scan('const a = <p\n  // contrast-ok: 짙은 배너 위\n  className="text-gray-300" />')).toEqual([])
  expect(scan('const a = <div>\n{/* contrast-ok: 짙은 배너 위 */}\n<p className="text-gray-300" /></div>')).toEqual([])
  expect(scan('const a = <div>\n{/* contrast-ok: */}\n<p className="text-gray-300" /></div>')).toHaveLength(1)
})

it('keeps text and field borders readable in every component', () => {
  const problems = ['app', 'components'].flatMap((dir) => sources(join(root, dir))).flatMap((file) =>
    scan(readFileSync(file, 'utf8')).map((problem) => `${file.slice(root.length + 1)}:${problem}`))
  expect(problems).toEqual([])
})

it('keeps placeholders readable', () => {
  // Tailwind의 기본 안내 글자는 gray-400이라 globals.css에서 바꾼 규칙이 있어야 한다.
  const css = readFileSync(join(__dirname, 'globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...css.matchAll(/([^{};]*::placeholder[^{]*)\{([^}]*)\}/g)]
  for (const field of ['input', 'textarea']) {
    const rule = rules.filter((match) => match[1]!.split(',').some((selector) => selector.trim() === `${field}::placeholder`)).at(-1)
    const name = rule?.[2]!.match(/@apply\s[^;]*?\btext-([\w-]+)/)?.[1] ?? 'gray-400'
    for (const background of ['white', 'canvas', 'gray-50']) {
      const under = color(background, white)!
      expect(contrast(color(name, under)!, under), `${field} placeholder ${name} on ${background}`).toBeGreaterThanOrEqual(4.5)
    }
  }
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
