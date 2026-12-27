import { describe, it, expect } from 'vitest'
import { renderDocumentShell } from '../../src/core/shell'
import { FOR_PASTING } from '../../src/core/draw-blocks'

describe('inline code styles for clipboard HTML (FOR_PASTING)', () => {
  it('enables inlineCodeStyles on FOR_PASTING', () => {
    expect(FOR_PASTING.inlineCodeStyles).toBe(true)
  })

  it('emits inline color/weight/style attributes on hljs spans when inlineCodeStyles is true', () => {
    const doc = {
      html: '<pre><code class="language-python">def greet():\n    # say hi\n    return "hi"</code></pre>',
      title: 'Snippet',
    }
    const html = renderDocumentShell(doc, { target: 'html', inlineCodeStyles: true })
    expect(html).toMatch(/<span[^>]*style="[^"]*color:[^"]*"[^>]*>def<\/span>/)
    expect(html).toMatch(/<span[^>]*style="[^"]*font-style:\s*italic[^"]*"[^>]*># say hi<\/span>/)
    expect(html).not.toContain('class="hljs-keyword"')
  })
})
