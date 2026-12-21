import type { AppTheme } from '../../../core/themes'

/** Apply the chosen app theme to the document root for CSS variable switching. */
export function applyAppTheme(theme: AppTheme, root: HTMLElement = document.documentElement): void {
  root.setAttribute('data-theme', theme)
}

/** Cycle system -> dark -> light -> system for the quick header toggle. */
export function nextAppTheme(current: AppTheme): AppTheme {
  if (current === 'system') return 'dark'
  if (current === 'dark') return 'light'
  return 'system'
}

export function themeButtonLabel(current: AppTheme): string {
  if (current === 'dark') return 'Theme: Dark (switch to light)'
  if (current === 'light') return 'Theme: Light (switch to system)'
  return 'Theme: System (switch to dark)'
}
