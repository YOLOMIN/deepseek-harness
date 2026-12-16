// @vitest-environment jsdom
import { cleanup,fireEvent,render,screen } from '@testing-library/react'
import { afterEach,expect,it,vi } from 'vitest'
import { Page } from '../src/client/Page.tsx'
import { gatewayEntries } from '../src/client/catalog.ts'
import { zh } from '../src/client/locales.ts'
import { apply } from '../src/client/index.ts'
import { MenuEntry } from '../src/client/MenuEntry.tsx'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
const t=(key:string)=>key in zh?zh[key as keyof typeof zh]:key
afterEach(()=>{ cleanup() })
it('lists only live platform integration routes with runtime addresses',()=>{
  const entries=gatewayEntries('http://127.0.0.1:3081','http://192.168.10.147:3080')
  expect(entries).toHaveLength(14)
  expect(JSON.stringify(entries.find(e=>e.path==='/api/aiops/chat')?.auth)).toContain('user: <USER_SUBJECT>')
  expect(JSON.stringify(entries.find(e=>e.path==='/api/aiops/browser-session')?.auth)).toContain('user: <USER_SUBJECT>')
  expect(entries.some(e=>JSON.stringify(e.auth).includes('X-SCMMS-User'))).toBe(false)
  expect(entries.find(e=>e.path==='/api/aiops/browser-session')?.example).toContain('\"tab\":\"mcp\"')
  expect(entries.find(e=>e.path==='/health')?.purpose).toBe('Gateway 健康检查')
  expect(JSON.stringify(entries.find(e=>e.path==='/health')?.response)).not.toContain('upstream')
  expect(entries.find(e=>e.path==='/api/aiops/approvals')).toBeTruthy()
  expect(entries.find(e=>e.path==='/api/aiops/approvals/{id}/approve')?.notes).toContain('/api/aiops/approvals')
  expect(entries.find(e=>e.path==='/api/aiops/approvals/{id}/approve')?.example).toContain('<APPROVAL_CALL_ID>')
  expect(entries.find(e=>e.path==='/api/aiops/permission')?.example).toContain('\"requestId\":\"<APPROVAL_CALL_ID>\"')
  expect(entries.some(e=>e.path.startsWith('/api/aiops/solutions'))).toBe(false)
  expect(zh.gateway).toBe('可用接口')
  expect(entries.find(e=>e.path==='/api/aiops/chat')?.example).toContain('http://127.0.0.1:3081')
  expect(entries.find(e=>e.path==='/api/aiops/chat')?.example).toContain('GATEWAY_TOKEN')
  expect(entries.find(e=>e.path==='/api/aiops/browser-session')).toBeTruthy()
  expect(entries.find(e=>e.path==='/platform-entry')?.example).toContain('http://192.168.10.147:3080/platform-entry?ticket=<ONE_TIME_TICKET>')
  expect(entries.find(e=>e.path==='/console')).toBeUndefined()
  expect(entries.some(e=>e.path.startsWith('/api/auth/'))).toBe(false)
  expect(entries.some(e=>e.path.startsWith('/platform-auth/'))).toBe(false)
  expect(entries.some(e=>e.path.startsWith('/api-docs'))).toBe(false)
  expect(entries.some(e=>e.path==='/api/platform-proxy/health')).toBe(false)
  expect(entries.some(e=>e.method==='DELETE')).toBe(false)
})
it('shows the catalog without an identity check and supports search and refresh',async()=>{
  const readCatalog=vi.fn(()=>gatewayEntries('http://127.0.0.1:3081','http://192.168.10.147:3080'))
  render(<Page t={t} readCatalog={readCatalog}/>)
  expect(screen.getByText('接口总数 · 14')).toBeTruthy()
  expect(screen.getByRole('heading',{ name:'Gateway 健康检查',level:2 })).toBeTruthy()
  expect(screen.getByText('认证要求')).toBeTruthy()
  expect(screen.queryByText(/本页只列/)).toBeNull()
  fireEvent.change(screen.getByRole('textbox'),{ target:{ value:'/api/aiops/browser-session' } })
  expect(screen.getByText('服务凭证')).toBeTruthy()
  expect(screen.getByText('Authorization: Bearer <GATEWAY_TOKEN>').tagName).toBe('CODE')
  expect(document.querySelectorAll('pre code')).toHaveLength(3)
  fireEvent.change(screen.getByRole('textbox'),{ target:{ value:'/api/aiops/chat' } })
  expect(screen.getByRole('button',{ name:/POST.*chat/ })).toBeTruthy()
  expect(screen.queryByRole('button',{ name:/GET.*health/ })).toBeNull()
  fireEvent.click(screen.getByRole('button',{ name:'刷新接口目录' }))
  expect(readCatalog).toHaveBeenCalledTimes(2)
})
it('registers an independent panel and preserves effect disposers',()=>{
  const entries:Array<{ name:string;id?:string;key?:string }>=[]
  const dispose=vi.fn()
  const ctx = {
    effect: (effect: () => unknown) => effect(),
    locale: { register: () => dispose, bind: () => t },
    slots: {
      inject: (_name: string, effect: () => unknown) => effect(),
      register(options: typeof entries[number]) { entries.push(options); return dispose },
    },
  }
  apply(ctx as never)
  expect(entries).toEqual(expect.arrayContaining([expect.objectContaining({ name:'main',key:'platform-api-docs' }),expect.objectContaining({ name:'settings.launcher.action',id:'platform-api-docs' })]))
})

it('opens the reference through the contributed More menu action',()=>{
  const calls:string[]=[]
  render(<MenuEntry {...({} as GlobalStandardProps)} t={t} closeMenu={()=>calls.push('close')} openPanel={()=>calls.push('open')}/>)
  fireEvent.click(screen.getByRole('menuitem',{ name:'对外 API 说明' }))
  expect(calls).toEqual(['close','open'])
})
