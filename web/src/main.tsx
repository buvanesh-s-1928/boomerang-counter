import '@fontsource-variable/anek-latin/wdth.css'
import './theme.css'
import './film.css'
import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { api, type Me, type Menu, type Sale } from './api'
import { useSocket } from './live'
import { Mark } from './ui'
import { WatchProvider, useWatch } from './watch'
import Sell from './Sell'
import SignIn from './SignIn'

const Customer = lazy(() => import('./Customer')), Bills = lazy(() => import('./Bills')), Today = lazy(() => import('./Today'))
const Flavours = lazy(() => import('./Flavours')), Camera = lazy(() => import('./Camera')), Scan = lazy(() => import('./Scan')), Setup = lazy(() => import('./Setup')), Routine = lazy(() => import('./Routine'))
const PAGES = [['/', 'Sell'], ['/scan', 'Scan'], ['/bills', 'Bills'], ['/today', 'Today'], ['/flavours', 'Flavours'], ['/routine', 'Routine'], ['/camera', 'Camera'], ['/settings', 'Settings']] as const

function Counter() {
  const [me, setMe] = useState<Me | null>(null), [down, setDown] = useState(false)
  const load = useCallback(() => { api<Me>('me').then((m) => { setMe(m); setDown(false) }).catch(() => setDown(true)) }, [])
  useEffect(() => { load(); addEventListener('signed-out', load); return () => removeEventListener('signed-out', load) }, [load])
  useEffect(() => { if (!down) return; const t = setInterval(load, 2000); return () => clearInterval(t) }, [down, load])
  if (!me) return down ? <p className="blank">Waiting for the counter to start</p> : null
  return me.user ? <WatchProvider><Desk me={me} onOut={load} /></WatchProvider> : <SignIn me={me} onIn={load} />
}

function Desk({ me, onOut }: { me: Me; onOut: () => void }) {
  const [path, setPath] = useState(location.pathname)
  const { state, online } = useSocket<{ sale: Sale; rev: number }>('staff')
  const [menu, setMenu] = useState<Menu | null>(null)
  const watch = useWatch()
  useEffect(() => { api<Menu>('menu').then(setMenu).catch(() => {}) }, [state?.rev])
  useEffect(() => { if (menu) watch.emptyAfter(menu.camera.empty_s) }, [menu?.camera.empty_s])
  useEffect(() => { const f = () => setPath(location.pathname); addEventListener('popstate', f); return () => removeEventListener('popstate', f) }, [])
  const owner = me.user!.role === 'owner', pages = PAGES.filter(([p]) => owner || p === '/' || p === '/scan' || p === '/routine' || p === '/bills')
  const here = pages.some(([p]) => p === path) ? path : '/'
  const go = (p: string) => { history.pushState(null, '', p); setPath(p); scrollTo(0, 0) }
  if (!state || !menu) return null
  const scale = state.sale.scale
  if (path === '/scan') return <Suspense fallback={null}><Scan menu={menu} onClose={() => go('/')} onUse={async (id) => { const had = state.sale.stage === 'done' ? [] : state.sale.tub.flavours; await api('sale/flavours', { flavours: [...new Set([...had, id])].slice(-4) }, 'PUT').catch(() => {}); go('/') }} /></Suspense>
  return (
    <div className="desk">
      <header className="bar">
        <a className="brand" href="/" onClick={(e) => { e.preventDefault(); go('/') }}><Mark /><span>Boomerang</span></a>
        <nav>{pages.map(([p, name]) => <a key={p} href={p} aria-current={p === here ? 'page' : undefined} onClick={(e) => { if (!e.ctrlKey && !e.metaKey) { e.preventDefault(); go(p) } }}>{name}</a>)}</nav>
        <p className="status" data-on={scale.online || undefined}>{!online ? 'Reconnecting' : scale.online ? (scale.test ? 'Practice scale' : 'Scale ready') : 'No scale'}</p>
        {watch.on && <p className="status" data-on>Camera on</p>}
        <button className="quiet" onClick={() => api('logout', {}).then(onOut)}>Sign out {me.user!.name}</button>
      </header>
      <Suspense fallback={null}>
        {here === '/bills' ? <Bills owner={owner} /> : here === '/today' ? <Today go={go} /> : here === '/flavours' ? <Flavours menu={menu} /> : here === '/routine' ? <Routine /> : here === '/camera' ? <Camera /> : here === '/settings' ? <Setup /> : <Sell sale={state.sale} menu={menu} onScan={() => go('/scan')} />}
      </Suspense>
    </div>
  )
}

class Safe extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false }
  static getDerivedStateFromError() { return { bad: true } }
  render() { return this.state.bad ? <div className="blank"><p>This screen stopped working. Bills are safe.</p><button className="main" onClick={() => location.reload()}>Open it again</button></div> : this.props.children }
}

createRoot(document.getElementById('root')!).render(<Safe><Suspense fallback={null}>{location.pathname === '/customer' ? <Customer /> : <Counter />}</Suspense></Safe>)
