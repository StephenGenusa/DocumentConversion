import type { BatchRow } from '../../../preload/types'
import { formatBytes } from '../../../core/output-meta'
import { IconAlertTriangle, IconCheckCircle, IconStopCircle } from './editor-icons'

function RowIcon({ status }: { status: BatchRow['status'] }): React.JSX.Element {
  if (status === 'saved') {
    return (
      <span className="batch-rows__icon batch-rows__icon--saved" aria-label="Saved">
        <IconCheckCircle />
      </span>
    )
  }
  if (status === 'error') {
    return (
      <span className="batch-rows__icon batch-rows__icon--error" aria-label="Error">
        <IconAlertTriangle />
      </span>
    )
  }
  return (
    <span className="batch-rows__icon batch-rows__icon--canceled" aria-label="Canceled">
      <IconStopCircle />
    </span>
  )
}

export function BatchResults({
  outDir,
  rows,
  onRetry,
  onDone,
}: {
  outDir: string
  rows: BatchRow[]
  onRetry: (index: number) => void
  onDone: () => void
}): React.JSX.Element {
  const saved = rows.filter((r) => r.status === 'saved').length
  const failed = rows.filter((r) => r.status === 'error').length
  const canceled = rows.filter((r) => r.status === 'canceled').length
  const totalBytes = rows.reduce((sum, r) => sum + (r.bytes ?? 0), 0)

  return (
    <div className={`result ${failed ? 'result--err' : 'result--ok'}`}>
      <p className="result__summary">
        <span className={`result__icon ${failed ? 'result__icon--err' : 'result__icon--ok'}`}>
          {failed ? <IconAlertTriangle /> : <IconCheckCircle />}
        </span>
        <span>
          {saved} converted{failed ? `, ${failed} failed` : ''}
          {canceled ? `, ${canceled} canceled` : ''} → <code>{outDir}</code>
          {totalBytes > 0 ? ` (${formatBytes(totalBytes)})` : ''}
        </span>
      </p>
      <ul className="batch-rows">
        {rows.map((r, i) => (
          <li key={i} className="batch-rows__row">
            <RowIcon status={r.status} />
            <span className="batch-rows__name" title={r.message ?? r.path}>
              {r.filename}
              {r.message ? ` — ${r.message}` : ''}
              {r.notes?.map((note) => ` — ${note}`).join('')}
            </span>
            {r.bytes !== undefined && <span className="batch-rows__size">{formatBytes(r.bytes)}</span>}
            {r.status === 'error' && (
              <button className="btn btn--mini" onClick={() => onRetry(i)}>
                Retry
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="result__actions">
        <button className="btn btn--primary" onClick={() => window.api.openPath(outDir)}>
          Open folder
        </button>
        <button className="btn btn--ghost" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  )
}
