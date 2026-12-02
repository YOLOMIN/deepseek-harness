/** Human evaluation shown before archiving an operations diagnosis in DSH. */
import { useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AiopsDiagnosisRating } from '@deepseek-ai/dsh-aiops-log-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, PropsHooks } from '@deepseek-ai/dsh-client-ui-slots'
import type { AiopsLocaleKey } from './locales.ts'

/** Pending human decision; callbacks settle the original sidebar operation. */
export interface DiagnosisArchiveRequest {
  readonly sessionId: SessionId
  readonly title: string
  readonly complete: () => void
  readonly cancel: () => void
}

/** DSH-owned evaluation state and persistence operation. */
export interface DiagnosisArchiveFace {
  hooks: { diagnosisArchive: HostObservable<DiagnosisArchiveRequest | null> }
  archiveDiagnosis: (sessionId: SessionId, rating: AiopsDiagnosisRating) => Promise<void>
}

type Props = PropsRuntime<'shell.overlay'> & PropsLocale<'aiops'>
  & InjectFace<Omit<DiagnosisArchiveFace, 'hooks'>> & PropsHooks<DiagnosisArchiveFace['hooks']>

/**
 * Render the pending DSH archive evaluation without creating platform-side records.
 * @param props - pending decision, persistence operation, and translated labels.
 * @returns the evaluation modal or null when no archive is pending.
 */
export function DiagnosisArchiveDialog({ useDiagnosisArchive, archiveDiagnosis, t }: Props) {
  const request = useDiagnosisArchive(value => value)
  if (request === null) return null
  return <DiagnosisArchiveForm key={request.sessionId} request={request} archiveDiagnosis={archiveDiagnosis} t={t} />
}

function DiagnosisArchiveForm({ request, archiveDiagnosis, t }: {
  request: DiagnosisArchiveRequest
  archiveDiagnosis: DiagnosisArchiveFace['archiveDiagnosis']
  t: (key: AiopsLocaleKey) => string
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function cancel(): void {
    if (!busy) request.cancel()
  }

  async function submit(rating: AiopsDiagnosisRating): Promise<void> {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await archiveDiagnosis(request.sessionId, rating)
      request.complete()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  function accurate(): void { void submit('accurate') }
  function inaccurate(): void { void submit('inaccurate') }

  return <Modal open onClose={cancel} closeLabel={t('archive.cancel')} title={t('archive.title')}
    description={t('archive.description')} footer={<>
      <Button variant="outline" disabled={busy} onClick={cancel}>{t('archive.cancel')}</Button>
      <Button variant="outline" disabled={busy} onClick={inaccurate}>{t('archive.inaccurate')}</Button>
      <Button disabled={busy} onClick={accurate}>{t('archive.accurate')}</Button>
    </>}>
    <p>{request.title}</p>
    {busy && <p role="status">{t('archive.pending')}</p>}
    {error && <p role="alert">{error}</p>}
  </Modal>
}
