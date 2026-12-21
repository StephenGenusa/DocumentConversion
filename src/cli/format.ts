import { formatBytes } from '../core/output-meta'

const RESET = '\x1b[0m'
const BOLD_RED = '\x1b[1;31m'
const YELLOW = '\x1b[33m'
const GREEN = '\x1b[32m'
const DIM = '\x1b[2m'

/** Colorize stderr messages only on interactive TTYs when NO_COLOR is unset. */
export function useColor(isTty: boolean, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!isTty) return false
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false
  if (env.TERM === 'dumb') return false
  return true
}

export function formatCliError(message: string, color: boolean): string {
  return color ? `${BOLD_RED}ERROR${RESET} ${message}` : `ERROR ${message}`
}

export function formatCliNote(scope: string, message: string, color: boolean): string {
  return color ? `${YELLOW}NOTE${RESET} ${DIM}${scope}:${RESET} ${message}` : `NOTE ${scope}: ${message}`
}

export function formatCliSummary(
  stats: { written: number; failed: number; bytes: number; elapsedMs: number },
  color: boolean,
): string {
  const files = `${stats.written} ${stats.written === 1 ? 'file' : 'files'}`
  const size = formatBytes(stats.bytes)
  const secs = `${(Math.max(0, stats.elapsedMs) / 1000).toFixed(1)}s`
  const failPart = stats.failed > 0 ? `, ${stats.failed} failed` : ''
  const plain = `Done: ${files} written (${size})${failPart} in ${secs}`
  if (!color) return plain
  const lead = stats.failed > 0 ? `${YELLOW}Done:${RESET}` : `${GREEN}Done:${RESET}`
  return `${lead} ${files} written ${DIM}(${size})${RESET}${failPart} ${DIM}in ${secs}${RESET}`
}
