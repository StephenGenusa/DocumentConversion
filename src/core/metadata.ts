import type { HubDocument } from './types'

/** User-supplied or extracted document-level metadata. */
export interface DocumentMetadata {
  title?: string
  author?: string
  /** BCP 47 human language tag (e.g. "en", "fr-CA"), never a programming language. */
  language?: string
  subject?: string
  date?: string
}

const BCP47_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/i

/** Normalize a BCP 47 human language tag, falling back to "en" if invalid or absent. */
export function safeDocLang(raw?: string): string {
  const trimmed = raw?.trim()
  if (!trimmed) return 'en'
  return BCP47_RE.test(trimmed) ? trimmed : 'en'
}

/**
 * Return a copy of `doc` with any non-empty metadata overrides applied.
 * Empty/whitespace strings are ignored so blank UI fields don't wipe extracted values.
 */
export function applyMetadata(doc: HubDocument, overrides?: DocumentMetadata): HubDocument {
  if (!overrides) return doc
  const next: HubDocument = { ...doc }
  const set = (key: 'title' | 'author' | 'docLanguage' | 'subject' | 'date', val?: string): void => {
    const t = val?.trim()
    if (t) next[key] = t
  }
  set('title', overrides.title)
  set('author', overrides.author)
  set('docLanguage', overrides.language)
  set('subject', overrides.subject)
  set('date', overrides.date)
  return next
}
