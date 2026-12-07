import { useState } from 'react'
import type { Entry } from './catalog.ts'
import type { Key } from './locales.ts'
import css from './Page.module.css'
export interface Injected { readCatalog:()=>Entry[] }
type Props=Injected & { t:(key:Key)=>string }
/** Public read-only reference; viewing entries grants no execution permissions. */
export function Page({ readCatalog,t }:Props) {
  const [entries,setEntries]=useState<Entry[]>(readCatalog)
  const [query,setQuery]=useState('')
  const [selected,setSelected]=useState<string>()
  const filtered=entries.filter(e=>`${e.path} ${e.purpose}`.toLowerCase().includes(query.toLowerCase()))
  const active=filtered.find(e=>e.id===selected)??filtered[0]
  return <section className={css.page}>
    <header><h1>{t('title')}</h1><p>{t('intro')}</p><strong>{t('count')}: {entries.length}</strong></header>
    <div className={css.toolbar}><input aria-label={t('search')} placeholder={t('search')} value={query} onChange={(e)=>{ setQuery(e.target.value) }}/><button onClick={()=>{ setEntries(readCatalog()) }}>{t('refresh')}</button></div>
    <div className={css.grid}><nav aria-label={t('panel')} className={css.list}>
      {(['gateway','local'] as const).map(group=>{
        const grouped=filtered.filter(e=>e.group===group)
        if (grouped.length===0) return null
        return <div key={group}><h2>{t(group)}</h2>{grouped.map(e=><button key={e.id} aria-pressed={e.id===active?.id} onClick={()=>{ setSelected(e.id) }}><b>{e.method}</b> <code>{e.path}</code><span>{e.purpose}</span></button>)}</div>
      })}
    </nav><article className={css.detail}>{active?<>
      <h2>{active.purpose}</h2><p><b>{active.method}</b> <code>{active.path}</code></p>
      <h3>{t('auth')}</h3><p>{active.auth}</p><h3>{t('parameters')}</h3><pre>{JSON.stringify(active.parameters,null,2)}</pre>
      <h3>{t('response')}</h3><pre>{typeof active.response==='string'?active.response:JSON.stringify(active.response,null,2)}</pre>
      <h3>{t('example')}</h3><pre>{active.example}</pre><h3>{t('notes')}</h3><p>{active.notes}</p>
    </>:<p>{t('empty')}</p>}</article></div>
  </section>
}
