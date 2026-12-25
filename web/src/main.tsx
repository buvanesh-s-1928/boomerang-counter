import '@fontsource-variable/anek-latin/wdth.css'
import './design/tokens.css'
import './design/parts.css'
import './screens.css'
import './film.css'
import { ChartColumn, IceCreamBowl, LogOut, ReceiptText, ScanLine, Settings, ShoppingBag, Users } from 'lucide-react'
import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { api, type Me, type Menu, type Sale } from './api'
import { useSocket } from './live'
import { Btn, Mark } from './ui'
import { WatchProvider, useWatch } from './watch'
import Sell from './Sell'
import SignIn from './SignIn'

const Customer = lazy(() => import('./Customer')), Bills = lazy(() => import('./Bills')), Sales = lazy(() => import('./Sales'))
const Flavours = lazy(() => import('./Flavours')), Team = lazy(() => import('./Team')), Scan = lazy(() => import('./Scan')), Setup = lazy(() => import('./Setup'))
const PAGES = [['/', 'Sell', ShoppingBag], ['/scan', 'Scan', ScanLine], ['/bills', 'Bills', ReceiptText], ['/sales', 'Sales', ChartColumn], ['/flavours', 'Flavours', IceCreamBowl], ['/team', 'Team', Users], ['/settings', 'Settings', Settings]] as const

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
  const owner = me.user!.role === 'owner', pages = PAGES.filter(([p]) => owner || p === '/' || p === '/scan' || p === '/bills')
  const here = pages.some(([p]) => p === path) ? path : '/'
  const go = (p: string) => { history.pushState(null, '', p); setPath(p); scrollTo(0, 0) }
  if (!state || !menu) return null
  const scale = state.sale.scale
  if (path === '/scan') return <Suspense fallback={null}><Scan menu={menu} cup={state.sale.stage === 'open' ? state.sale.lines.length + 1 : 1} onClose={() => go('/')} onUse={async (id) => { const had = state.sale.stage === 'done' ? [] : state.sale.tub.flavours; await api('sale/flavours', { flavours: [...new Set([...had, id])].slice(-4) }, 'PUT').catch(() => {}); go('/') }} /></Suspense>
  return (
    <div className="desk">
      <header className="rail">
        <a className="brand" href="/" aria-label="Boomerang" onClick={(e) => { e.preventDefault(); go('/') }}><Mark size={34} /></a>
        <nav>{pages.map(([p, name, Icon]) => <a key={p} href={p} aria-current={p === here ? 'page' : undefined} onClick={(e) => { if (!e.ctrlKey && !e.metaKey) { e.preventDefault(); go(p) } }}><Icon size={24} strokeWidth={1.9} />{name}</a>)}</nav>
        {watch.on && <p className="state" data-on><i className="dot" />Camera on</p>}
        <p className="state" data-on={(online && scale.online) || undefined}><i className="dot" />{!online ? 'Reconnecting' : scale.online ? (scale.test ? 'Practice scale' : 'Scale ready') : 'No scale'}</p>
        <button className="out" onClick={() => api('logout', {}).then(onOut)} aria-label={`Sign out ${me.user!.name}`}><LogOut size={22} strokeWidth={1.9} />Sign out</button>
      </header>
      <Suspense fallback={null}>
        {here === '/bills' ? <Bills owner={owner} menu={menu} shop={me.shop} /> : here === '/sales' ? <Sales go={go} /> : here === '/flavours' ? <Flavours menu={menu} /> : here === '/team' ? <Team /> : here === '/settings' ? <Setup /> : <Sell sale={state.sale} menu={menu} onScan={() => go('/scan')} />}
      </Suspense>
    </div>
  )
}

class Safe extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false }
  static getDerivedStateFromError() { return { bad: true } }
  render() { return this.state.bad ? <div className="blank"><p>This screen stopped working. Bills are safe.</p><Btn kind="primary" onClick={() => location.reload()}>Open it again</Btn></div> : this.props.children }
}

createRoot(document.getElementById('root')!).render(<Safe><Suspense fallback={null}>{location.pathname === '/customer' ? <Customer /> : <Counter />}</Suspense></Safe>)
