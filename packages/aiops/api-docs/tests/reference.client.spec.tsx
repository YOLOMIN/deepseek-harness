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
it('lists current gateway routes with service authentication and no legacy entry',()=>{
  const entries=gatewayEntries('https://gateway.example')
  expect(entries).toHaveLength(20)
  expect(entries.find(e=>e.path==='/api/aiops/chat')?.auth).toContain('X-SCMMS-User')
  expect(entries.find(e=>e.path==='/api/aiops/chat')?.example).toContain('GATEWAY_TOKEN')
  expect(entries.find(e=>e.path==='/api/aiops/browser-session')).toBeTruthy()
  expect(entries.find(e=>e.path==='/platform-entry')).toBeTruthy()
  expect(entries.find(e=>e.path==='/console')).toBeUndefined()
  expect(entries.find(e=>e.path==='/api/auth/local-login')?.group).toBe('local')
  expect(entries.find(e=>e.path==='/api/auth/local-identity')?.example).toContain('DSH_WEB_ORIGIN')
  expect(entries.find(e=>e.path==='/api/auth/local-logout')).toBeTruthy()
  expect(entries.find(e=>e.path==='/api/platform-proxy/health')?.auth).toContain('dsh-auth-')
  expect(entries.some(e=>e.method==='DELETE')).toBe(false)
  expect(entries.every(e=>!e.example.includes('192.168.'))).toBe(true)
})
it('shows the catalog without an identity check and supports search and refresh',async()=>{
  const readCatalog=vi.fn(()=>gatewayEntries('https://gateway.example'))
  render(<Page t={t} readCatalog={readCatalog}/>)
  expect(screen.getByText('接口总数: 20')).toBeTruthy()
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
