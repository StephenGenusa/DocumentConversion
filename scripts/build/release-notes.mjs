/**
 * Prints the GitHub release text for a version: the app's one-line summary,
 * that version's section of WhatsNew.md, and a link to the whole file at the
 * version's tag. The release workflow (.github/workflows/release.yml) uses it,
 * so every release reads like the ones made by hand up to 1.5.6.
 *
 *   node scripts/build/release-notes.mjs 1.5.7 > notes.md
 *   node scripts/build/release-notes.mjs 1.5.7 path/to/WhatsNew.md > notes.md
 *
 * The second form reads another copy of WhatsNew.md: the workflow passes the
 * tag's own copy, so a tag made before this script existed can still be
 * released.
 *
 * Fails when WhatsNew.md has no "## What's new in <version>" section, so a
 * release cannot go out without its notes.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SUMMARY =
  'Local document converter: 31 input formats to 15 outputs (PDF, Word, ODT, Markdown, HTML, EPUB, ' +
  'Kindle AZW3/AZW4, reveal.js slides, plain text, PNG/JPG page images, and CSV/JSON/Excel table ' +
  'extracts), plus the clipboard and web pages. Nothing is uploaded anywhere.'
const REPO = 'https://github.com/StephenGenusa/DocumentConversion'

const version = process.argv[2]?.replace(/^v/, '')
if (!version) {
  console.error('usage: node scripts/build/release-notes.mjs <version> [WhatsNew.md]')
  process.exit(2)
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const file = process.argv[3] ?? join(root, 'WhatsNew.md')
const lines = readFileSync(file, 'utf8').split(/\r?\n/)
const start = lines.findIndex((l) => l.trim() === `## What's new in ${version}`)
if (start < 0) {
  console.error(`release-notes: WhatsNew.md has no "## What's new in ${version}" section`)
  process.exit(1)
}
let end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
if (end < 0) end = lines.length
const section = lines.slice(start, end).join('\n').trim()

process.stdout.write(
  `${SUMMARY}\n\n${section}\n\nFull release notes: [WhatsNew.md](${REPO}/blob/v${version}/WhatsNew.md)\n`,
)
