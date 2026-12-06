import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'

export interface FindMatch {
  from: number
  to: number
}

export interface FindOptions {
  searchTerm: string
  replaceTerm: string
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
}

export interface FindState extends FindOptions {
  results: readonly FindMatch[]
  /** Index into `results`, or -1 when there are no matches. */
  activeIndex: number
  regexError: string | null
  decorations: DecorationSet
}

export const FIND_PLUGIN_KEY = new PluginKey<FindState>('findAndReplace')

/** Hard ceiling so a single-char or wildcard query on a huge document never stalls the UI. */
const MAX_RESULTS = 10_000
const WORD_CHAR = /[\p{L}\p{N}_]/u

const EMPTY_STATE: FindState = {
  searchTerm: '',
  replaceTerm: '',
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  results: [],
  activeIndex: -1,
  regexError: null,
  decorations: DecorationSet.empty,
}

type FindMeta =
  | { kind: 'query'; patch: Partial<FindOptions>; activeIndex?: number }
  | { kind: 'index'; activeIndex: number }
  | { kind: 'replace-term'; replaceTerm: string }
  | { kind: 'after-replace'; afterPos: number }
  | { kind: 'clear' }

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    findAndReplace: {
      setSearchQuery: (patch: Partial<FindOptions>) => ReturnType
      setReplaceTerm: (replaceTerm: string) => ReturnType
      findNext: () => ReturnType
      findPrevious: () => ReturnType
      replaceCurrent: () => ReturnType
      replaceAll: () => ReturnType
      clearSearch: () => ReturnType
    }
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function compilePattern(opts: Pick<FindOptions, 'searchTerm' | 'caseSensitive' | 'regex'>): {
  re: RegExp | null
  error: string | null
} {
  if (!opts.searchTerm) return { re: null, error: null }
  const flags = opts.caseSensitive ? 'g' : 'gi'
  try {
    const source = opts.regex ? opts.searchTerm : escapeRegex(opts.searchTerm)
    return { re: new RegExp(source, flags), error: null }
  } catch (err) {
    return { re: null, error: err instanceof Error ? err.message : 'Invalid regular expression' }
  }
}

/**
 * Search every textblock in `doc`, splitting at inline atoms (images, footnote
 * refs, inline math, hard breaks) so matches can span inline marks like bold or
 * links without ever swallowing an inline atom.
 */
export function findMatches(
  doc: PMNode,
  opts: Pick<FindOptions, 'searchTerm' | 'caseSensitive' | 'wholeWord' | 'regex'>,
): { results: FindMatch[]; regexError: string | null } {
  const { re, error } = compilePattern(opts)
  if (!re) return { results: [], regexError: error }

  const results: FindMatch[] = []

  const scanSegment = (text: string, startPos: number): void => {
    if (!text || results.length >= MAX_RESULTS) return
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1
        if (re.lastIndex > text.length) break
        continue
      }
      const start = m.index
      const end = start + m[0].length
      if (opts.wholeWord) {
        const before = start > 0 ? text[start - 1] : ''
        const after = end < text.length ? text[end] : ''
        if ((before && WORD_CHAR.test(before)) || (after && WORD_CHAR.test(after))) continue
      }
      results.push({ from: startPos + start, to: startPos + end })
      if (results.length >= MAX_RESULTS) break
    }
  }

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let text = ''
    let segStart = pos + 1
    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        if (!text) segStart = pos + 1 + offset
        text += child.text
      } else {
        if (text) {
          scanSegment(text, segStart)
          text = ''
        }
      }
    })
    if (text) scanSegment(text, segStart)
    return false
  })

  return { results, regexError: null }
}

function buildDecorations(doc: PMNode, results: readonly FindMatch[], activeIndex: number): DecorationSet {
  if (results.length === 0) return DecorationSet.empty
  const decos = results.map((r, i) =>
    Decoration.inline(r.from, r.to, {
      class: i === activeIndex ? 'find-match find-match--active' : 'find-match',
    }),
  )
  return DecorationSet.create(doc, decos)
}

/** First match at or after `from`, wrapping to 0; -1 if no matches. */
function nearestIndex(results: readonly FindMatch[], from: number): number {
  if (results.length === 0) return -1
  const found = results.findIndex((r) => r.from >= from)
  return found === -1 ? 0 : found
}

function replacementFor(doc: PMNode, match: FindMatch, state: FindState): string {
  if (!state.regex) return state.replaceTerm
  const matched = doc.textBetween(match.from, match.to, '')
  const flags = state.caseSensitive ? '' : 'i'
  try {
    return matched.replace(new RegExp(state.searchTerm, flags), state.replaceTerm)
  } catch {
    return state.replaceTerm
  }
}

export function getFindState(editor: Editor | null | undefined): FindState {
  if (!editor || editor.isDestroyed) return EMPTY_STATE
  return FIND_PLUGIN_KEY.getState(editor.state) ?? EMPTY_STATE
}

function stateWith(
  doc: PMNode,
  opts: FindOptions,
  pickIndex: (results: readonly FindMatch[]) => number,
): FindState {
  const { results, regexError } = findMatches(doc, opts)
  const activeIndex = results.length === 0 ? -1 : Math.max(0, Math.min(pickIndex(results), results.length - 1))
  return {
    ...opts,
    results,
    activeIndex,
    regexError,
    decorations: buildDecorations(doc, results, activeIndex),
  }
}

function selectMatch(state: EditorState, tr: EditorState['tr'], match: FindMatch | undefined): void {
  if (!match) return
  if (match.from >= 0 && match.to <= tr.doc.content.size) {
    tr.setSelection(TextSelection.create(tr.doc, match.from, match.to))
    tr.scrollIntoView()
  }
  void state
}

function replaceRange(tr: EditorState['tr'], from: number, to: number, replacement: string): void {
  if (!replacement) {
    tr.delete(from, to)
    return
  }
  const marks = tr.doc.resolve(from).marksAcross(tr.doc.resolve(to)) ?? []
  tr.replaceWith(from, to, tr.doc.type.schema.text(replacement, marks))
}

/**
 * Headless find-and-replace extension backed by ProseMirror decorations.
 *
 * Decorations never enter the document or `editor.getHTML()`, preserving the
 * hub round-trip invariant while highlighting matches across inline marks.
 */
export const FindAndReplace = Extension.create({
  name: 'findAndReplace',

  addCommands() {
    return {
      setSearchQuery:
        (patch) =>
        ({ state, tr, dispatch }) => {
          const prev = FIND_PLUGIN_KEY.getState(state) ?? EMPTY_STATE
          const nextOpts: FindOptions = {
            searchTerm: patch.searchTerm ?? prev.searchTerm,
            replaceTerm: patch.replaceTerm ?? prev.replaceTerm,
            caseSensitive: patch.caseSensitive ?? prev.caseSensitive,
            wholeWord: patch.wholeWord ?? prev.wholeWord,
            regex: patch.regex ?? prev.regex,
          }
          const { results } = findMatches(state.doc, nextOpts)
          const activeIndex = nearestIndex(results, state.selection.from)
          if (!dispatch) return true
          tr.setMeta(FIND_PLUGIN_KEY, { kind: 'query', patch, activeIndex } satisfies FindMeta)
          if (activeIndex !== -1) selectMatch(state, tr, results[activeIndex])
          dispatch(tr)
          return true
        },

      setReplaceTerm:
        (replaceTerm) =>
        ({ tr, dispatch }) => {
          if (!dispatch) return true
          tr.setMeta(FIND_PLUGIN_KEY, { kind: 'replace-term', replaceTerm } satisfies FindMeta)
          dispatch(tr)
          return true
        },

      findNext:
        () =>
        ({ state, tr, dispatch }) => {
          const current = FIND_PLUGIN_KEY.getState(state) ?? EMPTY_STATE
          if (current.results.length === 0) return false
          const nextIndex = (current.activeIndex + 1) % current.results.length
          if (!dispatch) return true
          tr.setMeta(FIND_PLUGIN_KEY, { kind: 'index', activeIndex: nextIndex } satisfies FindMeta)
          selectMatch(state, tr, current.results[nextIndex])
          dispatch(tr)
          return true
        },

      findPrevious:
        () =>
        ({ state, tr, dispatch }) => {
          const current = FIND_PLUGIN_KEY.getState(state) ?? EMPTY_STATE
          if (current.results.length === 0) return false
          const nextIndex = (current.activeIndex - 1 + current.results.length) % current.results.length
          if (!dispatch) return true
          tr.setMeta(FIND_PLUGIN_KEY, { kind: 'index', activeIndex: nextIndex } satisfies FindMeta)
          selectMatch(state, tr, current.results[nextIndex])
          dispatch(tr)
          return true
        },

      replaceCurrent:
        () =>
        ({ state, tr, dispatch }) => {
          const current = FIND_PLUGIN_KEY.getState(state) ?? EMPTY_STATE
          if (current.results.length === 0) return false
          const index = current.activeIndex >= 0 ? current.activeIndex : 0
          const match = current.results[index]
          if (!match) return false
          if (!dispatch) return true
          const replacement = replacementFor(state.doc, match, current)
          replaceRange(tr, match.from, match.to, replacement)
          const afterPos = match.from + replacement.length
          tr.setMeta(FIND_PLUGIN_KEY, { kind: 'after-replace', afterPos } satisfies FindMeta)
          const { results: nextResults } = findMatches(tr.doc, current)
          const nextIndex = nearestIndex(nextResults, afterPos)
          if (nextIndex !== -1) selectMatch(state, tr, nextResults[nextIndex])
          dispatch(tr)
          return true
        },

      replaceAll:
        () =>
        ({ state, tr, dispatch }) => {
          const current = FIND_PLUGIN_KEY.getState(state) ?? EMPTY_STATE
          if (current.results.length === 0) return false
          if (!dispatch) return true
          // Replace from back to front so earlier document offsets stay valid;
          // one transaction means a single Undo reverses the whole replace-all.
          for (let i = current.results.length - 1; i >= 0; i--) {
            const match = current.results[i]
            const replacement = replacementFor(state.doc, match, current)
            replaceRange(tr, match.from, match.to, replacement)
          }
          tr.setMeta(FIND_PLUGIN_KEY, { kind: 'after-replace', afterPos: 0 } satisfies FindMeta)
          dispatch(tr)
          return true
        },

      clearSearch:
        () =>
        ({ tr, dispatch }) => {
          if (!dispatch) return true
          tr.setMeta(FIND_PLUGIN_KEY, { kind: 'clear' } satisfies FindMeta)
          dispatch(tr)
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: FIND_PLUGIN_KEY,
        state: {
          init: () => EMPTY_STATE,
          apply: (tr, prev, _oldState, newState) => {
            const meta = tr.getMeta(FIND_PLUGIN_KEY) as FindMeta | undefined
            if (meta) {
              if (meta.kind === 'clear') {
                return { ...EMPTY_STATE, caseSensitive: prev.caseSensitive, wholeWord: prev.wholeWord, regex: prev.regex }
              }
              if (meta.kind === 'replace-term') {
                return { ...prev, replaceTerm: meta.replaceTerm }
              }
              if (meta.kind === 'index') {
                const activeIndex =
                  prev.results.length === 0 ? -1 : Math.max(0, Math.min(meta.activeIndex, prev.results.length - 1))
                return {
                  ...prev,
                  activeIndex,
                  decorations: buildDecorations(newState.doc, prev.results, activeIndex),
                }
              }
              if (meta.kind === 'after-replace') {
                return stateWith(newState.doc, prev, (results) => nearestIndex(results, meta.afterPos))
              }
              if (meta.kind === 'query') {
                const nextOpts: FindOptions = {
                  searchTerm: meta.patch.searchTerm ?? prev.searchTerm,
                  replaceTerm: meta.patch.replaceTerm ?? prev.replaceTerm,
                  caseSensitive: meta.patch.caseSensitive ?? prev.caseSensitive,
                  wholeWord: meta.patch.wholeWord ?? prev.wholeWord,
                  regex: meta.patch.regex ?? prev.regex,
                }
                return stateWith(
                  newState.doc,
                  nextOpts,
                  (results) => meta.activeIndex ?? nearestIndex(results, newState.selection.from),
                )
              }
            }
            if (!tr.docChanged) return prev
            if (!prev.searchTerm) return prev
            return stateWith(newState.doc, prev, (results) => nearestIndex(results, newState.selection.from))
          },
        },
        props: {
          decorations: (state) => FIND_PLUGIN_KEY.getState(state)?.decorations ?? DecorationSet.empty,
        },
      }),
    ]
  },
})
