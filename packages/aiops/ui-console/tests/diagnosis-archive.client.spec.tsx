// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { DiagnosisArchiveDialog } from '../src/client/DiagnosisArchive.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

function fixture(archiveDiagnosis = vi.fn(async () => {})) {
  const request = { sessionId: SessionId('diagnosis-one'), title: '人工评价测试', complete: vi.fn(), cancel: vi.fn() }
  const props = { useDiagnosisArchive: () => request, archiveDiagnosis, t: (key: keyof typeof zh) => zh[key] }
  render(<DiagnosisArchiveDialog {...props as ComponentProps<typeof DiagnosisArchiveDialog>} />)
  return { request, archiveDiagnosis }
}

it('stores a human judgment through DSH before settling the sidebar archive', async () => {
  const { request, archiveDiagnosis } = fixture()
  fireEvent.click(screen.getByRole('button', { name: '不准确，归档' }))
  await waitFor(() => expect(request.complete).toHaveBeenCalledOnce())
  expect(archiveDiagnosis).toHaveBeenCalledWith(SessionId('diagnosis-one'), 'inaccurate')
  expect(request.cancel).not.toHaveBeenCalled()
})

it('preserves the pending request and reports a rejected durable write', async () => {
  const archiveDiagnosis = vi.fn(async () => { throw new Error('storage unavailable') })
  const { request } = fixture(archiveDiagnosis)
  fireEvent.click(screen.getByRole('button', { name: '准确，归档' }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('storage unavailable'))
  expect(request.complete).not.toHaveBeenCalled()
})

it('cancels without writing an evaluation or completing the archive', () => {
  const { request, archiveDiagnosis } = fixture()
  fireEvent.click(screen.getAllByRole('button', { name: '取消' })[1]!)
  expect(request.cancel).toHaveBeenCalledOnce()
  expect(archiveDiagnosis).not.toHaveBeenCalled()
  expect(request.complete).not.toHaveBeenCalled()
})
