import type { ReactNode } from 'react'
import { initials, useLive } from './live'
import { Logo } from './ui'

const TABS: [string, string, boolean][] = [['/counter', 'Counter', false], ['/floor', 'Floor', false], ['/owner', 'Owner', true]]

export function Shell({ children }: { children: ReactNode }) {
  const { pub, state, path, go, signOut, online } = useLive()
  const user = pub!.user!
  const failed = state?.outbox.failed ?? 0
  return (
    <>
      <header className="top">
        <a className="brand" href="/" onClick={(e) => { e.preventDefault(); go(user.role === 'owner' ? '/owner' : '/counter') }}><Logo />{pub!.brand}</a>
        <nav aria-label="Main">
          {TABS.filter(([, , ownerOnly]) => !ownerOnly || user.role === 'owner').map(([p, t]) => (
            <a key={p} href={p} aria-current={path === p ? 'page' : undefined} onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(p) } }}>{t}</a>
          ))}
        </nav>
        <span className="grow" />
        <div className="dots" aria-label="System status">
          <span className={online ? 'dot' : 'dot bad'}>{online ? 'Live' : 'Offline'}</span>
          <span className={pub!.speech.ears && pub!.speech.voice ? 'dot' : 'dot off'} title={pub!.speech.error}>Voice</span>
          {user.role === 'owner' && <span className={failed ? 'dot bad' : 'dot'}>{failed ? `${failed} unsent` : 'Alerts ok'}</span>}
        </div>
        <div className="who"><span className="avatar">{initials(user.name)}</span><span>{user.name}</span><button className="btn ghost sm" onClick={signOut}>Sign out</button></div>
      </header>
      {!online && <div className="banner bad" role="alert">Lost the connection to the shop computer. This page reconnects by itself.</div>}
      {children}
    </>
  )
}
