import type { TargetFormat } from './types'

/**
 * Curated themes for the desktop app UI, document outputs (PDF, HTML, EPUB),
 * and reveal.js slide decks.
 *
 * Pure and offline-first: every theme is a small, self-contained CSS block
 * using system font stacks (no webfonts or external URLs).
 */

export const APP_THEMES = ['system', 'light', 'dark'] as const
export type AppTheme = (typeof APP_THEMES)[number]
export const DEFAULT_APP_THEME: AppTheme = 'system'

export const DOCUMENT_THEMES = ['clean', 'editorial', 'technical', 'modern', 'compact'] as const
export type DocumentTheme = (typeof DOCUMENT_THEMES)[number]
export const DEFAULT_DOCUMENT_THEME: DocumentTheme = 'clean'

export const DOCUMENT_THEME_LABELS: Record<DocumentTheme, string> = {
  clean: 'Clean (default)',
  editorial: 'Editorial (serif)',
  technical: 'Technical',
  modern: 'Modern accent',
  compact: 'Compact',
}

/** Outputs styled by the document theme stylesheet. */
export const DOCUMENT_THEME_TARGETS: readonly TargetFormat[] = ['pdf', 'html', 'epub']

export const SLIDE_THEMES = ['light', 'slate', 'midnight', 'paper'] as const
export type SlideTheme = (typeof SLIDE_THEMES)[number]
export const DEFAULT_SLIDE_THEME: SlideTheme = 'light'

export const SLIDE_THEME_LABELS: Record<SlideTheme, string> = {
  light: 'Minimal light',
  slate: 'Dark slate',
  midnight: 'Midnight indigo',
  paper: 'Warm paper',
}

export function isAppTheme(value: unknown): value is AppTheme {
  return typeof value === 'string' && (APP_THEMES as readonly string[]).includes(value)
}

export function isDocumentTheme(value: unknown): value is DocumentTheme {
  return typeof value === 'string' && (DOCUMENT_THEMES as readonly string[]).includes(value)
}

export function isSlideTheme(value: unknown): value is SlideTheme {
  return typeof value === 'string' && (SLIDE_THEMES as readonly string[]).includes(value)
}

export function normalizeDocumentTheme(value: unknown): DocumentTheme {
  return isDocumentTheme(value) ? value : DEFAULT_DOCUMENT_THEME
}

export function normalizeSlideTheme(value: unknown): SlideTheme {
  return isSlideTheme(value) ? value : DEFAULT_SLIDE_THEME
}

const DOCUMENT_THEME_CSS: Record<DocumentTheme, string> = {
  clean: '',
  editorial: `
  body {
    font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Book Antiqua", Palatino, serif;
    line-height: 1.68; color: #1c1917; max-width: 42rem;
  }
  h1, h2, h3, h4 { font-weight: 600; letter-spacing: -0.01em; color: #1c1917; }
  h1 { font-size: 2.05rem; padding-bottom: 0.35em; border-bottom: 1px solid #d6d3d1; }
  h2 { font-size: 1.45rem; margin-top: 1.8em; }
  blockquote { border-left: 3px solid #a8a29e; font-style: italic; color: #44403c; padding: 0.25em 1.1em; }
  th { background: #f5f4f0; font-weight: 600; text-align: left; }
  th, td { border-color: #d6d3d1; }
  pre { background: #f5f4f0; border: 1px solid #e7e5e4; }
  code { background: #f5f4f0; }
`,
  technical: `
  body { color: #18181b; line-height: 1.56; }
  h1, h2, h3, h4 { letter-spacing: -0.015em; color: #09090b; }
  h1 { font-size: 1.95rem; padding-bottom: 0.3em; border-bottom: 2px solid #e4e4e7; }
  h2 { font-size: 1.42rem; padding-bottom: 0.25em; border-bottom: 1px solid #e4e4e7; }
  blockquote { border-left: 4px solid #3b82f6; background: #f8fafc; padding: 0.55em 1em; border-radius: 0 6px 6px 0; color: #334155; }
  blockquote > :last-child { margin-bottom: 0; }
  th { background: #f4f4f5; font-weight: 600; text-align: left; color: #18181b; }
  tbody tr:nth-child(even) { background: #fafafa; }
  th, td { border-color: #e4e4e7; }
  pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; }
  a { color: #2563eb; }
`,
  modern: `
  body { color: #1e293b; line-height: 1.6; }
  h1, h2, h3, h4 { letter-spacing: -0.02em; color: #0f172a; }
  h1 { font-size: 2.05rem; color: #312e81; padding-left: 0.55em; border-left: 4px solid #4f46e5; }
  h2 { font-size: 1.45rem; color: #3730a3; margin-top: 1.8em; }
  h3 { color: #1e293b; }
  a { color: #4f46e5; }
  blockquote { border-left: 4px solid #6366f1; background: #f5f7ff; padding: 0.6em 1.05em; border-radius: 0 8px 8px 0; color: #334155; }
  blockquote > :last-child { margin-bottom: 0; }
  th { background: #eef2ff; color: #312e81; font-weight: 600; text-align: left; }
  th, td { border-color: #dbeafe; }
  tbody tr:nth-child(even) { background: #fafbff; }
  pre { background: #f8fafc; border: 1px solid #e0e7ff; border-radius: 8px; }
  code { background: #eef2ff; color: #312e81; }
  pre code { background: none; color: inherit; }
`,
  compact: `
  body { font-size: 0.9rem; line-height: 1.42; margin: 1.5rem auto; padding: 0 1.1rem; max-width: 52rem; }
  h1, h2, h3, h4 { margin: 1.15em 0 0.35em; line-height: 1.2; }
  h1 { font-size: 1.55rem; } h2 { font-size: 1.25rem; } h3 { font-size: 1.08rem; }
  p, ul, ol, dl, blockquote, table { margin-bottom: 0.65em; }
  th, td { padding: 0.25em 0.5em; }
  th { background: #f4f4f5; font-weight: 600; text-align: left; }
  pre { padding: 0.65em 0.8em; font-size: 0.76em; }
`,
}

/** Additional CSS appended to BASE_CSS for PDF and standalone HTML outputs. */
export function documentThemeCss(theme: DocumentTheme = DEFAULT_DOCUMENT_THEME): string {
  return DOCUMENT_THEME_CSS[normalizeDocumentTheme(theme)]
}

/**
 * E-reader-safe theme overrides for EPUB output.
 * Deliberately sets no body background or foreground color so reader night and
 * sepia themes continue to own the page.
 */
const EPUB_THEME_CSS: Record<DocumentTheme, string> = {
  clean: '',
  editorial: `body { font-family: Georgia, serif; line-height: 1.65; }
h1 { padding-bottom: 0.25em; border-bottom: 1px solid #bbb; }
blockquote { border-left: 3px solid #999; padding-left: 0.9em; font-style: italic; }
`,
  technical: `h1, h2, h3 { font-family: sans-serif; }
h1, h2 { padding-bottom: 0.2em; border-bottom: 1px solid #ccc; }
blockquote { border-left: 3px solid #3b82f6; padding-left: 0.9em; }
pre { border: 1px solid #ccc; padding: 0.6em; border-radius: 4px; }
`,
  modern: `h1, h2, h3 { font-family: sans-serif; }
h1 { border-left: 4px solid #4f46e5; padding-left: 0.5em; }
blockquote { border-left: 3px solid #6366f1; padding-left: 0.9em; }
`,
  compact: `body { line-height: 1.38; margin: 0.6em; }
h1, h2, h3 { margin: 0.9em 0 0.3em; }
th, td { padding: 0.2em 0.4em; }
`,
}

export function epubThemeCss(theme: DocumentTheme = DEFAULT_DOCUMENT_THEME): string {
  return EPUB_THEME_CSS[normalizeDocumentTheme(theme)]
}

const SLIDE_THEME_CSS: Record<SlideTheme, string> = {
  light: `
  :root {
    --r-background-color: #ffffff;
    --r-main-font: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --r-heading-font: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --r-main-color: #18181b;
    --r-heading-color: #0f172a;
    --r-link-color: #4f46e5;
    --r-link-color-hover: #4338ca;
    --r-selection-background-color: #c7d2fe;
    --r-heading-text-transform: none;
    --r-heading-font-weight: 700;
  }
  .reveal h1, .reveal h2, .reveal h3 { letter-spacing: -0.02em; }
  .reveal th { background: #f4f4f5; }
  .reveal blockquote { border-left: 4px solid #6366f1; padding-left: 0.8em; text-align: left; box-shadow: none; background: #f8fafc; }
`,
  slate: `
  :root {
    --r-background-color: #0f172a;
    --r-main-font: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --r-heading-font: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --r-main-color: #e2e8f0;
    --r-heading-color: #f8fafc;
    --r-link-color: #818cf8;
    --r-link-color-hover: #a5b4fc;
    --r-selection-background-color: #4f46e5;
    --r-heading-text-transform: none;
    --r-heading-font-weight: 700;
  }
  .reveal h1, .reveal h2, .reveal h3 { letter-spacing: -0.02em; }
  .reveal th { background: rgba(148, 163, 184, 0.16); }
  .reveal th, .reveal td { border-color: rgba(148, 163, 184, 0.3); }
  .reveal blockquote { border-left: 4px solid #818cf8; padding-left: 0.8em; text-align: left; box-shadow: none; background: rgba(30, 41, 59, 0.75); }
  .reveal .slide-number { background: rgba(15, 23, 42, 0.7); color: #cbd5e1; }
  .reveal .progress { color: #818cf8; }
`,
  midnight: `
  :root {
    --r-background-color: #111026;
    --r-main-font: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --r-heading-font: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --r-main-color: #e4e4f7;
    --r-heading-color: #ffffff;
    --r-link-color: #a5b4fc;
    --r-link-color-hover: #c7d2fe;
    --r-selection-background-color: #6366f1;
    --r-heading-text-transform: none;
    --r-heading-font-weight: 700;
  }
  .reveal h1, .reveal h2, .reveal h3 { letter-spacing: -0.02em; }
  .reveal h1 { color: #c7d2fe; }
  .reveal th { background: rgba(165, 180, 252, 0.15); }
  .reveal th, .reveal td { border-color: rgba(165, 180, 252, 0.28); }
  .reveal blockquote { border-left: 4px solid #a5b4fc; padding-left: 0.8em; text-align: left; box-shadow: none; background: rgba(30, 27, 75, 0.65); }
  .reveal .slide-number { background: rgba(17, 16, 38, 0.75); color: #c7d2fe; }
  .reveal .progress { color: #a5b4fc; }
`,
  paper: `
  :root {
    --r-background-color: #faf6ef;
    --r-main-font: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --r-heading-font: Georgia, "Iowan Old Style", "Palatino Linotype", Palatino, serif;
    --r-main-color: #292524;
    --r-heading-color: #1c1917;
    --r-link-color: #b45309;
    --r-link-color-hover: #92400e;
    --r-selection-background-color: #fde68a;
    --r-heading-text-transform: none;
    --r-heading-font-weight: 600;
  }
  .reveal th { background: #f0e8da; }
  .reveal th, .reveal td { border-color: #d6ccc2; }
  .reveal blockquote { border-left: 4px solid #b45309; padding-left: 0.8em; text-align: left; box-shadow: none; background: #f4ede1; font-style: italic; }
  .reveal .progress { color: #b45309; }
`,
}

/** Theme CSS for reveal.js decks. Declares `--r-background-color` so codeCss() matches light/dark automatically. */
export function slideThemeCss(theme: SlideTheme = DEFAULT_SLIDE_THEME): string {
  return SLIDE_THEME_CSS[normalizeSlideTheme(theme)]
}
