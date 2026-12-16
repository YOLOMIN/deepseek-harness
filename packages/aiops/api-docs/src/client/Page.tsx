import { useState } from 'react'
import type { AuthenticationRequirement, Entry } from './catalog.ts'
import type { Key } from './locales.ts'
import css from './Page.module.css'

export interface Injected { readCatalog:()=>Entry[] }
type Props=Injected & { t:(key:Key)=>string }

function InlineCodeText({ value }: { value: string }) {
  return <>{value.split(/(`[^`]*`)/g).map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={index} className={css.inlineCode}>{part.slice(1, -1)}</code>
    }
    return part
  })}</>
}

function TextSection({ title, value }: { title: string; value: string }) {
  return <section className={css.section}><h3>{title}</h3><p className={css.prose}><InlineCodeText value={value}/></p></section>
}

function CodeSection({ title, value }: { title: string; value: string }) {
  return <section className={css.section}><h3>{title}</h3><pre className={css.codeBlock}><code>{value}</code></pre></section>
}

function AuthenticationSection({ title, items }: { title: string; items: readonly AuthenticationRequirement[] }) {
  return <section className={css.section}><h3>{title}</h3><dl className={css.authList}>{items.map(item => <div className={css.authItem} key={`${item.label}-${item.code ?? ''}`}>
    <dt>{item.label}</dt>
    <dd>
      {item.code !== undefined && <code className={css.authCode}>{item.code}</code>}
      {item.description !== undefined && <p className={css.authDescription}>{item.description}</p>}
    </dd>
  </div>)}</dl></section>
}

/** In-app read-only reference; viewing entries grants no execution permissions. */
export function Page({ readCatalog,t }:Props) {
  const [entries,setEntries]=useState<Entry[]>(readCatalog)
  const [query,setQuery]=useState('')
  const [selected,setSelected]=useState<string>()
  const filtered=entries.filter(e=>`${e.path} ${e.purpose}`.toLowerCase().includes(query.toLowerCase()))
  const active=filtered.find(e=>e.id===selected)??filtered[0]
  return <section className={css.page}>
    <header className={css.header}>
      <div><h1>{t('title')}</h1><p>{t('intro')}</p></div>
      <strong className={css.count}>{t('count')} · {entries.length}</strong>
    </header>
    <div className={css.toolbar}><input aria-label={t('search')} placeholder={t('search')} value={query} onChange={(e)=>{ setQuery(e.target.value) }}/><button onClick={()=>{ setEntries(readCatalog()) }}>{t('refresh')}</button></div>
    <div className={css.grid}><nav aria-label={t('panel')} className={css.list}>
      <h2>{t('gateway')}</h2>{filtered.map(e=><button key={e.id} aria-pressed={e.id===active?.id} onClick={()=>{ setSelected(e.id) }}>
        <code className={css.method}>{e.method}</code>
        <span className={css.navCopy}><code className={css.navPath}>{e.path}</code><span>{e.purpose}</span></span>
      </button>)}
    </nav><article className={css.detail}>{active?<>
      <div className={css.detailHeader}>
        <h2>{active.purpose}</h2>
        <div className={css.endpoint}>
          <code className={css.method}>{active.method}</code><code className={css.pathCode}>{active.path}</code>
        </div>
      </div>
      <AuthenticationSection title={t('auth')} items={active.auth}/>
      <div className={css.ioGrid}>
        <CodeSection title={t('parameters')} value={JSON.stringify(active.parameters,null,2)}/>
        <CodeSection title={t('response')} value={typeof active.response==='string'?active.response:JSON.stringify(active.response,null,2)}/>
      </div>
      <CodeSection title={t('example')} value={active.example}/>
      <TextSection title={t('notes')} value={active.notes}/>
    </>:<p>{t('empty')}</p>}</article></div>
  </section>
}
