import { parseDocument } from 'htmlparser2'
import { Element, Text, type AnyNode } from 'domhandler'

/**
 * Lightweight pure-TS MathML-to-TeX converter.
 *
 * Covers the MathML presentation subset produced by Wikipedia, arXiv HTML,
 * LibreOffice, and browsers so MathJax can render it offline alongside
 * TeX formulas already in the hub.
 */

const SYMBOL_MAP: Readonly<Record<string, string>> = {
  'α': '\\alpha',
  'β': '\\beta',
  'γ': '\\gamma',
  'δ': '\\delta',
  'ε': '\\epsilon',
  'ϵ': '\\varepsilon',
  'ζ': '\\zeta',
  'η': '\\eta',
  'θ': '\\theta',
  'ι': '\\iota',
  'κ': '\\kappa',
  'λ': '\\lambda',
  'μ': '\\mu',
  'ν': '\\nu',
  'ξ': '\\xi',
  'π': '\\pi',
  'ρ': '\\rho',
  'σ': '\\sigma',
  'τ': '\\tau',
  'υ': '\\upsilon',
  'φ': '\\phi',
  'ϕ': '\\varphi',
  'χ': '\\chi',
  'ψ': '\\psi',
  'ω': '\\omega',
  'Γ': '\\Gamma',
  'Δ': '\\Delta',
  'Θ': '\\Theta',
  'Λ': '\\Lambda',
  'Ξ': '\\Xi',
  'Π': '\\Pi',
  'Σ': '\\Sigma',
  'Υ': '\\Upsilon',
  'Φ': '\\Phi',
  'Ψ': '\\Psi',
  'Ω': '\\Omega',
  '∞': '\\infty',
  '±': '\\pm',
  '∓': '\\mp',
  '×': '\\times',
  '÷': '\\div',
  '⋅': '\\cdot',
  '·': '\\cdot',
  '≤': '\\leq',
  '≥': '\\geq',
  '≠': '\\neq',
  '≈': '\\approx',
  '≡': '\\equiv',
  '→': '\\rightarrow',
  '←': '\\leftarrow',
  '↔': '\\leftrightarrow',
  '⇒': '\\Rightarrow',
  '⇐': '\\Leftarrow',
  '⇔': '\\Leftrightarrow',
  '∈': '\\in',
  '∉': '\\notin',
  '⊂': '\\subset',
  '⊆': '\\subseteq',
  '∪': '\\cup',
  '∩': '\\cap',
  '∅': '\\emptyset',
  '∀': '\\forall',
  '∃': '\\exists',
  '∇': '\\nabla',
  '∂': '\\partial',
  '∑': '\\sum',
  '∏': '\\prod',
  '∫': '\\int',
  '…': '\\dots',
  '−': '-',
}

function mapSymbols(raw: string): string {
  let out = ''
  for (const ch of raw) {
    out += SYMBOL_MAP[ch] ?? ch
  }
  return out
}

function localName(tag: string): string {
  const lower = tag.toLowerCase()
  const colon = lower.indexOf(':')
  return colon >= 0 ? lower.slice(colon + 1) : lower
}

function elementChildren(el: Element): Element[] {
  return el.children.filter((c): c is Element => c instanceof Element)
}

function plainText(node: AnyNode): string {
  if (node instanceof Text) return node.data
  if (node instanceof Element) return node.children.map(plainText).join('')
  return ''
}

function findAnnotation(el: Element): string | null {
  for (const child of elementChildren(el)) {
    const name = localName(child.name)
    if (name === 'annotation') {
      const enc = (child.attribs.encoding ?? '').toLowerCase()
      if (enc === 'application/x-tex' || enc === 'tex' || enc === 'latex') {
        const tex = plainText(child).trim()
        if (tex) return tex
      }
    }
    const found = findAnnotation(child)
    if (found) return found
  }
  return null
}

function joinTokens(parts: string[]): string {
  let out = ''
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim()
    if (!part) continue
    if (!out) {
      out = part
      continue
    }
    const prev = out[out.length - 1]
    const next = part[0]
    const tightBefore = prev === '(' || prev === '[' || prev === '{' || prev === '_' || prev === '^'
    const tightAfter = next === ')' || next === ']' || next === '}' || next === ',' || next === '.' || next === ';'
    out += tightBefore || tightAfter ? part : ` ${part}`
  }
  return out
}

function nodeToTex(node: AnyNode): string {
  if (node instanceof Text) return mapSymbols(node.data.replace(/\s+/g, ' ').trim())
  if (!(node instanceof Element)) return ''

  const name = localName(node.name)
  const kids = elementChildren(node)

  switch (name) {
    case 'math':
    case 'mrow':
    case 'mstyle':
    case 'mpadded':
    case 'merror':
      return joinTokens(node.children.map(nodeToTex))
    case 'semantics': {
      const tex = findAnnotation(node)
      if (tex) return tex
      return kids.length > 0 ? nodeToTex(kids[0]) : ''
    }
    case 'annotation':
    case 'annotation-xml':
      return ''
    case 'mi':
    case 'mn':
      return mapSymbols(plainText(node).replace(/\s+/g, ' ').trim())
    case 'mo':
      return mapSymbols(plainText(node).replace(/\s+/g, ' ').trim())
    case 'mtext': {
      const text = plainText(node).replace(/\s+/g, ' ').trim()
      return text ? `\\text{${text.replace(/([{}#%&$_])/g, '\\$1')}}` : ''
    }
    case 'mspace':
      return '\\,'
    case 'mfrac': {
      const num = kids[0] ? nodeToTex(kids[0]) : ''
      const den = kids[1] ? nodeToTex(kids[1]) : ''
      return `\\frac{${num}}{${den}}`
    }
    case 'msqrt':
      return `\\sqrt{${joinTokens(node.children.map(nodeToTex))}}`
    case 'mroot': {
      const base = kids[0] ? nodeToTex(kids[0]) : ''
      const idx = kids[1] ? nodeToTex(kids[1]) : ''
      return idx ? `\\sqrt[${idx}]{${base}}` : `\\sqrt{${base}}`
    }
    case 'msup': {
      const base = kids[0] ? nodeToTex(kids[0]) : ''
      const sup = kids[1] ? nodeToTex(kids[1]) : ''
      return `${base}^{${sup}}`
    }
    case 'msub': {
      const base = kids[0] ? nodeToTex(kids[0]) : ''
      const sub = kids[1] ? nodeToTex(kids[1]) : ''
      return `${base}_{${sub}}`
    }
    case 'msubsup': {
      const base = kids[0] ? nodeToTex(kids[0]) : ''
      const sub = kids[1] ? nodeToTex(kids[1]) : ''
      const sup = kids[2] ? nodeToTex(kids[2]) : ''
      return `${base}_{${sub}}^{${sup}}`
    }
    case 'mover': {
      const base = kids[0] ? nodeToTex(kids[0]) : ''
      const over = kids[1] ? nodeToTex(kids[1]) : ''
      if (over === '¯' || over === '-') return `\\overline{${base}}`
      if (over === '^' || over === 'ˆ') return `\\hat{${base}}`
      if (over === '~' || over === '˜') return `\\tilde{${base}}`
      if (over === '→' || over === '\\rightarrow') return `\\vec{${base}}`
      return `\\overset{${over}}{${base}}`
    }
    case 'munder': {
      const base = kids[0] ? nodeToTex(kids[0]) : ''
      const under = kids[1] ? nodeToTex(kids[1]) : ''
      if (under === '_' || under === '¯') return `\\underline{${base}}`
      return `\\underset{${under}}{${base}}`
    }
    case 'munderover': {
      const base = kids[0] ? nodeToTex(kids[0]) : ''
      const under = kids[1] ? nodeToTex(kids[1]) : ''
      const over = kids[2] ? nodeToTex(kids[2]) : ''
      return `${base}_{${under}}^{${over}}`
    }
    case 'mfenced': {
      const open = node.attribs.open ?? '('
      const close = node.attribs.close ?? ')'
      const sep = node.attribs.separators ?? ','
      const inner = kids.map(nodeToTex).join(`${sep} `)
      return `\\left${open}${inner}\\right${close}`
    }
    case 'mtable': {
      const rows = kids
        .filter((c) => localName(c.name) === 'mtr')
        .map((row) =>
          elementChildren(row)
            .filter((cell) => localName(cell.name) === 'mtd')
            .map((cell) => joinTokens(cell.children.map(nodeToTex)))
            .join(' & '),
        )
      return `\\begin{matrix}${rows.join(' \\\\ ')}\\end{matrix}`
    }
    case 'mtr':
    case 'mtd':
      return joinTokens(node.children.map(nodeToTex))
    default:
      return joinTokens(node.children.map(nodeToTex))
  }
}

/** Convert a `<math>...</math>` HTML/XML fragment to TeX, or null when empty. */
export function mathmlToTex(mathHtml: string): string | null {
  const doc = parseDocument(mathHtml, { xmlMode: false, decodeEntities: true })
  const root = doc.children.find((c): c is Element => c instanceof Element && localName(c.name) === 'math')
  if (!root) return null
  const annotated = findAnnotation(root)
  if (annotated) return annotated
  const tex = nodeToTex(root).trim()
  return tex || null
}
