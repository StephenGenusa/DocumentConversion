import { describe, it, expect } from 'vitest'
import { mathmlToTex } from '../../src/core/mathml-tex'
import { readHtml } from '../../src/core/readers/html'

describe('mathmlToTex', () => {
  it('converts common MathML elements to TeX', () => {
    expect(mathmlToTex('<math><mfrac><mrow><mi>a</mi><mo>+</mo><mi>b</mi></mrow><mn>2</mn></mfrac></math>')).toBe(
      '\\frac{a + b}{2}',
    )
    expect(mathmlToTex('<math><msqrt><mrow><msup><mi>x</mi><mn>2</mn></msup><mo>+</mo><msup><mi>y</mi><mn>2</mn></msup></mrow></msqrt></math>')).toBe(
      '\\sqrt{x^{2} + y^{2}}',
    )
    expect(mathmlToTex('<math><mroot><mi>x</mi><mn>3</mn></mroot></math>')).toBe('\\sqrt[3]{x}')
    expect(mathmlToTex('<math><msubsup><mi>x</mi><mi>i</mi><mn>2</mn></msubsup></math>')).toBe('x_{i}^{2}')
    expect(mathmlToTex('<math><msub><mi>H</mi><mn>2</mn></msub><mi>O</mi></math>')).toBe('H_{2} O')
  })

  it('prefers an embedded LaTeX annotation when present', () => {
    const ml =
      '<math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math>'
    expect(mathmlToTex(ml)).toBe('E = mc^2')
  })

  it('converts Greek/operator Unicode symbols and matrices', () => {
    expect(mathmlToTex('<math><mi>α</mi><mo>≤</mo><mi>β</mi><mo>⋅</mo><mi>∞</mi></math>')).toContain('\\alpha')
    expect(mathmlToTex('<math><mi>α</mi><mo>≤</mo><mi>β</mi></math>')).toContain('\\leq')
    const matrix =
      '<math><mtable><mtr><mtd><mn>1</mn></mtd><mtd><mn>2</mn></mtd></mtr><mtr><mtd><mn>3</mn></mtd><mtd><mn>4</mn></mtd></mtr></mtable></math>'
    expect(mathmlToTex(matrix)).toBe('\\begin{matrix}1 & 2 \\\\ 3 & 4\\end{matrix}')
  })

  it('returns null for empty MathML', () => {
    expect(mathmlToTex('<math></math>')).toBeNull()
  })
})

describe('readHtml MathML support', () => {
  it('converts inline and display MathML elements into hub math markup', async () => {
    const page =
      '<html><body>' +
      '<p>Inline <math><msup><mi>x</mi><mn>2</mn></msup></math> here.</p>' +
      '<p><math display="block"><mfrac><mn>1</mn><mi>n</mi></mfrac></math></p>' +
      '</body></html>'
    const doc = await readHtml({ bytes: Buffer.from(page, 'utf8'), filename: 'math.html' })
    expect(doc.html).toContain('<code class="language-math">x^{2}</code>')
    expect(doc.html).toContain('<pre><code class="language-math">\\frac{1}{n}</code></pre>')
  })
})
