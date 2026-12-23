import '@fontsource-variable/bricolage-grotesque/wdth.css'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/nunito-sans'
import '@fontsource-variable/inter'
import './styles.css'
import './design.css'
import './gelato.css'
import { Component, lazy, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Login, Setup } from './Auth'
import { LiveProvider, useLive } from './live'
import { GelatoShell } from './GelatoShell'
import { ServiceScripts } from './components/ServiceScripts'
import { VoiceProvider } from './voice/VoiceContext'

const Floor = lazy(() => import('./Floor'))
const Scoops = lazy(() => import('./pages/Scoops'))
const ServiceRoutines = lazy(() => import('./pages/ServiceRoutines'))
const TodaysFlavours = lazy(() => import('./pages/TodaysFlavours'))
const BillHistory = lazy(() => import('./pages/BillHistory'))
const Analysis = lazy(() => import('./pages/Analysis'))
const OwnerOverview = lazy(() => import('./pages/OwnerOverview'))
const StaffActivity = lazy(() => import('./pages/StaffActivity'))
const OwnerBillHistory = lazy(() => import('./pages/OwnerBillHistory'))
const StockFlavours = lazy(() => import('./pages/StockFlavours'))
const AnalysisFinance = lazy(() => import('./pages/AnalysisFinance'))
const OwnerFloor = lazy(() => import('./pages/OwnerFloor'))
const Hq = lazy(() => import('./Hq'))

const GELATO_PATHS = ['/scoops', '/counter', '/service', '/flavours', '/bills', '/analysis', '/owner', '/owner/activity', '/owner/bills', '/owner/stock', '/owner/finance']

function App() {
  const { pub, state, path, go } = useLive()
  if (!pub) return null
  if (pub.setup_needed) return <Setup />
  if (!pub.user) return <Login />
  const owner = pub.user.role === 'owner'

  if (path === '/' || (path !== '/floor' && !GELATO_PATHS.includes(path))) {
    queueMicrotask(() => go(owner ? '/owner' : '/scoops'))
    return null
  }

  if (path === '/floor') {
    if (owner) {
      return (
        <Suspense fallback={null}>
          {state ? (
            <OwnerFloor />
          ) : (
            <div className="gelato-app" style={{ gridTemplateColumns: '1fr', placeItems: 'center' }}>
              <div className="g-card" style={{ padding: '28px 36px' }}>Opening the parlour…</div>
            </div>
          )}
        </Suspense>
      )
    }
    return (
      <Suspense fallback={null}>
        {state ? (
          <GelatoShell
            active="/floor"
            title="Floor Monitor"
            subtitle="Counter camera recording and service scripts."
          >
            <div className="g-floor-scope">
              <Floor enableRecording showHandovers={false} serviceScripts={<ServiceScripts />} />
            </div>
          </GelatoShell>
        ) : (
          <div className="gelato-app" style={{ gridTemplateColumns: '1fr', placeItems: 'center' }}>
            <div className="g-card" style={{ padding: '28px 36px' }}>Opening the parlour…</div>
          </div>
        )}
      </Suspense>
    )
  }

  if (!state) {
    return (
      <div className="gelato-app" style={{ gridTemplateColumns: '1fr', placeItems: 'center' }}>
        <div className="g-card" style={{ padding: '28px 36px' }}>Opening the parlour…</div>
      </div>
    )
  }

  const page =
    path === '/owner/finance' && owner ? <AnalysisFinance /> :
    path === '/owner/stock' && owner ? <StockFlavours /> :
    path === '/owner/bills' && owner ? <OwnerBillHistory /> :
    path === '/owner/activity' && owner ? <StaffActivity /> :
    (path === '/owner' || path === '/counter') && owner ? <OwnerOverview /> :
    path === '/service' ? <ServiceRoutines /> :
    path === '/flavours' ? <TodaysFlavours /> :
    path === '/bills' ? <BillHistory /> :
    path === '/analysis' ? <Analysis /> :
    <Scoops />

  return <Suspense fallback={null}>{page}</Suspense>
}

class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state: { err: Error | null } = { err: null }
  static getDerivedStateFromError(err: Error) { return { err } }
  render() {
    if (!this.state.err) return this.props.children
    return (
      <main className="page">
        <section className="card empty">
          <b>Something went wrong on this screen</b>
          <span>{this.state.err.message}</span>
          <button className="btn primary sm" style={{ marginTop: 10, justifySelf: 'center' }} onClick={() => location.reload()}>Reload screen</button>
        </section>
      </main>
    )
  }
}

// Head office is a separate site with its own sign-in, so it must not start the shop's live connection.
const root = createRoot(document.getElementById('root')!)
if (location.pathname.startsWith('/hq')) root.render(<ErrorBoundary><Suspense fallback={null}><Hq /></Suspense></ErrorBoundary>)
else root.render(<ErrorBoundary><LiveProvider><VoiceProvider><App /></VoiceProvider></LiveProvider></ErrorBoundary>)
