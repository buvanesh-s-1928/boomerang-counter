import '@fontsource-variable/anek-latin/wdth.css'
import './style.css'
import './film.css'
import './room.css'
import './bill.css'
import { LockKeyhole } from 'lucide-react'
import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { api, type Me, type Menu, type Sale } from './api'
import { inkOn } from './film/looks'
import { useSocket } from './live'
import { practice } from './practice'
import { Btn, Mark } from './ui'
import { Backdrop } from './wall'
import { useWatch, WatchProvider } from './watch'
import Sell from './Sell'
import SignIn from './SignIn'

const Customer = lazy(() => import('./Customer')), Bill = lazy(() => import('./Bill')), Day = lazy(() => import('./Day')), Scan = lazy(() => import('./Scan')), Setup = lazy(() => import('./Setup'))
const PAGES = [['/', 'Sell'], ['/day', 'Day'], ['/settings', 'Settings']] as const

function Counter() {
  const [me, setMe] = useState<Me | null>(null), [down, setDown] = useState(false)
  const load = useCallback(() => { api<Me>('me').then((m) => { setMe(m); setDown(false) }).catch(() => setDown(true)) }, [])
  useEffect(() => { load(); addEventListener('signed-out', load); return () => removeEventListener('signed-out', load) }, [load])
  useEffect(() => { if (!down) return; const t = setInterval(load, 2000); return () => clearInterval(t) }, [down, load])
  if (!me) return down ? <p className="blank">Waiting for the counter to start</p> : null
  // the phone watch sits outside the lock, so it keeps going when the till locks itself
  return <WatchProvider>{me.user ? <Desk me={me} onOut={load} /> : <SignIn me={me} onIn={load} />}</WatchProvider>
}

function Desk({ me, onOut }: { me: Me; onOut: () => void }) {
  const [path, setPath] = useState(location.pathname), [set, setSet] = useState('#DCE7EE')
  const { state, online } = useSocket<{ sale: Sale; rev: number }>('staff'), [menu, setMenu] = useState<Menu | null>(null), watch = useWatch()
  useEffect(() => { api<Menu>('menu').then(setMenu).catch(() => {}) }, [state?.rev])
  useEffect(() => { const f = () => setPath(location.pathname); addEventListener('popstate', f); return () => removeEventListener('popstate', f) }, [])
  // the till locks itself when nobody touches it, so it has to hear about touches; and it asks now and then whether it has been locked
  useEffect(() => {
    let last = 0
    const used = () => { if (Date.now() - last > 45_000) { last = Date.now(); api('touch', {}).catch(() => {}) } }
    const ask = setInterval(() => api<Me>('me').then((m) => { if (!m.user) onOut() }).catch(() => {}), 20_000)
    addEventListener('pointerdown', used); addEventListener('keydown', used)
    return () => { clearInterval(ask); removeEventListener('pointerdown', used); removeEventListener('keydown', used); practice.stop() }
  }, [])
  const stage = state?.sale.stage; useEffect(() => watch.pause(stage === 'qr'), [stage])
  if (!state || !menu) return null
  const owner = me.user!.role === 'owner', pages = PAGES.filter(([p]) => owner || p !== '/settings'), here = pages.some(([p]) => p === path) ? path : '/', { sale } = state
  const go = (p: string) => { history.pushState(null, '', p); setPath(p); scrollTo(0, 0) }
  if (path === '/scan') return <Suspense fallback={null}><Scan menu={menu} demo={sale.demo} cup={sale.stage === 'open' ? sale.lines.length + 1 : 1} onClose={() => go('/')} onUse={async (ids) => { await api('sale/flavours', { flavours: ids }, 'PUT').catch(() => {}); go('/') }} /></Suspense>
  return (
    <div className="room" style={{ '--set': set, '--ink': inkOn(set) } as React.CSSProperties}>
      <div className="wall-back"><Backdrop set={set} /></div>
      <header className="bar">
        <a className="home" href="/" aria-label="Boomerang" onClick={(e) => { e.preventDefault(); go('/') }}><Mark size={36} /></a>
        <nav>{pages.map(([p, name]) => <a key={p} href={p} aria-current={p === here ? 'page' : undefined} onClick={(e) => { if (!e.ctrlKey && !e.metaKey) { e.preventDefault(); go(p) } }}>{name}</a>)}</nav>
        <button className="me" onClick={() => api('logout', {}).then(onOut)} aria-label={`Lock the till, signed in as ${me.user!.name}`}><LockKeyhole size={19} strokeWidth={2.2} /><span>{me.user!.name}</span></button>
        <p className="state" data-on={(online && sale.scale.online) || undefined}><i className="dot" /><span>{!online ? 'Reconnecting' : sale.scale.online ? (sale.scale.test ? 'Practice scale' : 'Scale ready') : 'No scale'}</span></p>
        {watch.on && <p className="state" data-on><i className="dot" /><span>Phone watch on</span></p>}
      </header>
      <Suspense fallback={null}>{here === '/day' ? <Day owner={owner} menu={menu} shop={me.shop} rev={state.rev} onSet={setSet} /> : here === '/settings' ? <Setup menu={menu} rev={state.rev} onSet={setSet} /> : <Sell sale={sale} menu={menu} shop={me.shop} owner={owner} onScan={() => go('/scan')} onSet={setSet} />}</Suspense>
    </div>
  )
}

class Safe extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false }
  static getDerivedStateFromError() { return { bad: true } }
  render() { return this.state.bad ? <div className="blank"><p>This screen stopped working. Bills are safe.</p><Btn kind="go" onClick={() => location.reload()}>Open it again</Btn></div> : this.props.children }
}

// after an update, a page left open asks for files that are gone: load the new page instead
addEventListener('vite:preloadError', (e) => { e.preventDefault(); location.reload() })
createRoot(document.getElementById('root')!).render(<Safe><Suspense fallback={null}>{location.pathname === '/customer' ? <Customer /> : location.pathname === '/bill' ? <Bill /> : <Counter />}</Suspense></Safe>)
