/**
 * Toolbar icons, drawn inline.
 *
 * Deliberately not an icon package. This app is offline-first and the renderer
 * bundle is already 1.5 MB with a size warning nobody has examined, so a new
 * runtime dependency for fifteen glyphs is a poor trade. An icon FONT is out of
 * the question outright: a missing glyph renders as a tofu box, which is the
 * exact failure this project has already chased through its own OCR fixtures.
 *
 * Bold, italic, underline and strikethrough are NOT here. They are letterforms
 * in the toolbar itself, because that is what every editor does and a drawn "B"
 * reads worse than a bold B.
 */
const svg = {
  width: 16,
  height: 16,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const

/** The three rules a list icon is built from: one per line of "text". */
const LIST_LINES = 'M6 4h8M6 8h8M6 12h8'

export function IconCode(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M5.5 4 2 8l3.5 4" />
      <path d="M10.5 4 14 8l-3.5 4" />
    </svg>
  )
}

export function IconBulletList(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d={LIST_LINES} />
      {[4, 8, 12].map((y) => (
        <circle key={y} cx="2.6" cy={y} r="1" fill="currentColor" stroke="none" />
      ))}
    </svg>
  )
}

export function IconOrderedList(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d={LIST_LINES} />
      {['1', '2', '3'].map((n, i) => (
        <text
          key={n}
          x="0.2"
          y={6 + i * 4}
          fontSize="5.5"
          fontFamily="inherit"
          fill="currentColor"
          stroke="none"
        >
          {n}
        </text>
      ))}
    </svg>
  )
}

/**
 * A pair of quotation marks. Drawn filled rather than stroked: the first
 * attempt was the blockquote's own rendering — a heavy left rule beside three
 * lines of text — and at 16px that is indistinguishable from an align icon.
 */
export function IconQuote(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path
        fill="currentColor"
        stroke="none"
        d="M2.6 3.6h3.9v3.6c0 2.2-1.3 3.7-3.6 4.4l-.7-1.5c1.3-.4 2.1-1.1 2.2-2.2H2.6z"
      />
      <path
        fill="currentColor"
        stroke="none"
        d="M9.5 3.6h3.9v3.6c0 2.2-1.3 3.7-3.6 4.4l-.7-1.5c1.3-.4 2.1-1.1 2.2-2.2H9.5z"
      />
    </svg>
  )
}

export function IconLink(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M6.9 9.1a2.75 2.75 0 0 0 3.9 0l2-2a2.75 2.75 0 0 0-3.9-3.9l-.8.8" />
      <path d="M9.1 6.9a2.75 2.75 0 0 0-3.9 0l-2 2a2.75 2.75 0 0 0 3.9 3.9l.8-.8" />
    </svg>
  )
}

export function IconTable(): React.JSX.Element {
  return (
    <svg {...svg}>
      <rect x="2" y="3" width="12" height="10" rx="1" />
      <path d="M2 6.5h12M6.7 6.5V13M11.3 6.5V13" />
    </svg>
  )
}

export function IconRule(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M2 8h12" />
    </svg>
  )
}

export function IconImage(): React.JSX.Element {
  return (
    <svg {...svg}>
      <rect x="2" y="3" width="12" height="10" rx="1.2" />
      <circle cx="5.5" cy="6.2" r="1" fill="currentColor" stroke="none" />
      <path d="m2.5 11.5 3.2-3 2.5 2.2 2-1.8 3.3 2.6" />
    </svg>
  )
}

export function IconUndo(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M2.5 6.5h7.25a3.25 3.25 0 1 1 0 6.5H7.5" />
      <path d="M5.5 3.5 2.5 6.5l3 3" />
    </svg>
  )
}

export function IconRedo(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M13.5 6.5H6.25a3.25 3.25 0 1 0 0 6.5H8.5" />
      <path d="M10.5 3.5 13.5 6.5l-3 3" />
    </svg>
  )
}

/** "Clear formatting": a letter T with the conventional cross beside it. */
export function IconClear(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M2 4V3h7.5v1" />
      <path d="M5.75 3.2v9.6" />
      <path d="M4 12.8h3.5" />
      <path d="M10.5 9.5 14.5 13.5M14.5 9.5 10.5 13.5" />
    </svg>
  )
}

/** Two boxes joined by an arrow: a flowchart, for the Diagram menu. */
export function IconDiagram(): React.JSX.Element {
  return (
    <svg {...svg}>
      <rect x="1.5" y="2.5" width="5" height="4" rx="1" />
      <rect x="9.5" y="9.5" width="5" height="4" rx="1" />
      <path d="M4 6.5v4.5h5.5" />
    </svg>
  )
}

/** A gear, for the Settings button in the header. Eight teeth: still a gear at 16 px, not a sun. */
export function IconSettings(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M12.85 6.79L14.53 7.02L14.53 8.98L12.85 9.21L12.29 10.57L13.31 11.92L11.92 13.31L10.57 12.29L9.21 12.85L8.98 14.53L7.02 14.53L6.79 12.85L5.43 12.29L4.08 13.31L2.69 11.92L3.71 10.57L3.15 9.21L1.47 8.98L1.47 7.02L3.15 6.79L3.71 5.43L2.69 4.08L4.08 2.69L5.43 3.71L6.79 3.15L7.02 1.47L8.98 1.47L9.21 3.15L10.57 3.71L11.92 2.69L13.31 4.08L12.29 5.43Z" />
      <circle cx="8" cy="8" r="2.2" />
    </svg>
  )
}

/** A cross, for closing a dialog. */
export function IconClose(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  )
}

/** A magnifying glass, for Find and Replace in the editor toolbar. */
export function IconSearch(): React.JSX.Element {
  return (
    <svg {...svg}>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.2 10.2 14 14" />
    </svg>
  )
}

/** Brand emblem matching the application icon: document with crisp conversion arrows. */
export function IconBrand({ size = 28 }: { size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden={true} focusable={false}>
      <defs>
        <linearGradient id="dc-brand-grad" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#4338ca" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#dc-brand-grad)" />
      <path d="M8.5 6.5h9.5l4.5 4.5v14.5a1.5 1.5 0 0 1-1.5 1.5H8.5A1.5 1.5 0 0 1 7 25.5V8A1.5 1.5 0 0 1 8.5 6.5Z" fill="#fff" fillOpacity=".96" />
      <path d="M18 6.5V11h4.5" fill="#c7d2fe" />
      <path d="M10.5 13.5h7M10.5 17h5.5M10.5 20.5h4" stroke="#a5b4fc" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="22.5" cy="22.5" r="7" fill="#3730a3" />
      <path d="M19.3 21.3a3.6 3.6 0 0 1 5.9-1.1M25.7 23.7a3.6 3.6 0 0 1-5.9 1.1" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M24.2 18.6l1.3 1.7-2.1.3M20.8 26.4l-1.3-1.7 2.1-.3" fill="#fff" />
    </svg>
  )
}

/** Hero graphic for the DropZone: layered document cards with directional transform badge. */
export function IconDropHero(): React.JSX.Element {
  return (
    <svg width="56" height="56" viewBox="0 0 56 56" fill="none" aria-hidden={true} focusable={false}>
      <rect x="8" y="10" width="26" height="34" rx="5" fill="var(--accent-soft, #eef2ff)" stroke="var(--accent-border, #c7d2fe)" strokeWidth="1.5" />
      <rect x="15" y="6" width="28" height="36" rx="5" fill="var(--surface, #fff)" stroke="var(--accent, #6366f1)" strokeWidth="1.6" />
      <path d="M34 6v8h9" stroke="var(--accent, #6366f1)" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M21 19h14M21 24.5h14M21 30h9" stroke="var(--accent-border, #a5b4fc)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="40" cy="40" r="10" fill="var(--accent, #6366f1)" />
      <path d="M36 40h8M41 36.5 44.5 40 41 43.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function IconFolderOpen(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M2 5.5A1.5 1.5 0 0 1 3.5 4h3.2l1.4 1.5h4.4A1.5 1.5 0 0 1 14 7v5.5A1.5 1.5 0 0 1 12.5 14h-9A1.5 1.5 0 0 1 2 12.5v-7Z" />
    </svg>
  )
}

export function IconClipboard(): React.JSX.Element {
  return (
    <svg {...svg}>
      <rect x="5.2" y="2" width="5.6" height="2.6" rx="0.8" />
      <path d="M5.2 3.4H3.8A1.3 1.3 0 0 0 2.5 4.7v8.5a1.3 1.3 0 0 0 1.3 1.3h8.4a1.3 1.3 0 0 0 1.3-1.3V4.7a1.3 1.3 0 0 0-1.3-1.3h-1.4" />
    </svg>
  )
}

export function IconGlobe(): React.JSX.Element {
  return (
    <svg {...svg}>
      <circle cx="8" cy="8" r="5.75" />
      <ellipse cx="8" cy="8" rx="2.7" ry="5.75" />
      <path d="M2.5 8h11" />
    </svg>
  )
}

export function IconSun(): React.JSX.Element {
  return (
    <svg {...svg}>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" />
    </svg>
  )
}

export function IconMoon(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M13.2 9.6A5.4 5.4 0 0 1 6.4 2.8a5.5 5.5 0 1 0 6.8 6.8Z" />
    </svg>
  )
}

export function IconSystem(): React.JSX.Element {
  return (
    <svg {...svg}>
      <rect x="2" y="2.5" width="12" height="8.5" rx="1.4" />
      <path d="M5.5 13.5h5M8 11v2.5" />
    </svg>
  )
}

export function IconCheckCircle(): React.JSX.Element {
  return (
    <svg {...svg}>
      <circle cx="8" cy="8" r="6" />
      <path d="m5.4 8.2 1.8 1.8 3.6-3.8" />
    </svg>
  )
}

export function IconAlertTriangle(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M8 2.4 14 13H2L8 2.4Z" />
      <path d="M8 6.3v3.1" />
      <circle cx="8" cy="11.2" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconStopCircle(): React.JSX.Element {
  return (
    <svg {...svg}>
      <circle cx="8" cy="8" r="6" />
      <rect x="5.8" y="5.8" width="4.4" height="4.4" rx="0.6" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconLightbulb(): React.JSX.Element {
  return (
    <svg {...svg}>
      <path d="M5.5 11.2h5M6.2 13.5h3.6M8 2a4 4 0 0 0-2.5 7.1c.4.4.7 1 .7 1.6v.5h3.6v-.5c0-.6.3-1.2.7-1.6A4 4 0 0 0 8 2Z" />
    </svg>
  )
}

export function IconFileText(): React.JSX.Element {
  return (
    <svg {...svg} width={14} height={14}>
      <path d="M3.5 2h5.8L12.5 5.2V13a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z" />
      <path d="M9 2v3.5h3.5M5.2 8.5h5.6M5.2 11h3.8" />
    </svg>
  )
}

export function IconBook(): React.JSX.Element {
  return (
    <svg {...svg} width={14} height={14}>
      <path d="M3 3.2A1.5 1.5 0 0 1 4.5 2H13v11.5H4.5A1.5 1.5 0 0 0 3 14.5V3.2Z" />
      <path d="M3 12.2A1.5 1.5 0 0 1 4.5 11H13" />
    </svg>
  )
}

export function IconPresentation(): React.JSX.Element {
  return (
    <svg {...svg} width={14} height={14}>
      <rect x="2" y="2.5" width="12" height="8" rx="1.2" />
      <path d="M8 10.5v3M5 13.5h6" />
    </svg>
  )
}

export function IconGrid(): React.JSX.Element {
  return (
    <svg {...svg} width={14} height={14}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.2" />
      <path d="M2 6.2h12M2 9.8h12M6.5 2.5v11" />
    </svg>
  )
}

export function IconGrip(): React.JSX.Element {
  return (
    <svg {...svg} width={14} height={14}>
      <circle cx="5.5" cy="4" r="1" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="4" r="1" fill="currentColor" stroke="none" />
      <circle cx="5.5" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="5.5" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="12" r="1" fill="currentColor" stroke="none" />
    </svg>
  )
}
