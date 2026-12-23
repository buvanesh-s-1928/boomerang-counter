import { useEffect, useState, type ReactNode } from 'react'
import { Camera } from './Camera'
import { clock, rupees, useLive, type Handover, type Incident } from './live'
import { useNow } from './ui'

function Match({ h }: { h: Handover }) {
  const now = useNow(1)
  const left = Math.max(0, Math.ceil(h.due - now))
  return <li className={`row between ${h.status}`} style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}><span>{h.label}</span>
    <b className={h.status === 'unbilled' ? 'down' : h.status === 'verified' ? 'up' : 'mute'}>{h.status === 'pending' ? `Waiting for bill, ${left >= 120 ? Math.ceil(left / 60) + ' min' : left + 's'}` : h.status === 'verified' ? `✓ Billed ${rupees(h.bill_total ?? 0)}` : `✕ No bill, ${rupees(h.est)}`}</b></li>
}

export function Alerts({ list, empty }: { list: Incident[]; empty: string }) {
  return !list.length ? <div className="empty"><b>{empty}</b></div> : <div>{list.map((i) => (
    <div key={i.id} className={`incident${i.status === 'dismissed' ? ' done' : ''}`}><span className={`sev ${i.severity}`} /><div><b>{i.title}</b><div className="mute" style={{ fontSize: 14 }}>{i.detail}</div>
      {i.snapshot ? <img src={`/api/snapshots/${i.id}.jpg`} alt="Camera snapshot of the alert" /> : null}</div><span className="mute num" style={{ fontSize: 13 }}>{clock(i.ts)}</span></div>))}</div>
}

export default function Floor({
  enableRecording = false,
  serviceScripts,
  showHandovers = true,
  branchId,
  showStageHeader = false,
}: {
  enableRecording?: boolean
  serviceScripts?: ReactNode
  showHandovers?: boolean
  branchId?: string
  showStageHeader?: boolean
} = {}) {
  const { state, pub } = useLive()
  const s = state!, owner = pub!.user!.role === 'owner'
  const isSecondaryBranch = !!branchId && branchId !== 'all' && branchId !== '1'
  const today = new Date(s.now * 1000).toDateString()
  const alerts = isSecondaryBranch
    ? []
    : s.report.incidents.filter((i) => new Date(i.ts * 1000).toDateString() === today && i.source !== 'sample')
  const handovers = isSecondaryBranch ? [] : s.handovers
  const [, force] = useState(0)
  useEffect(() => { const t = setInterval(() => force((n) => n + 1), 30000); return () => clearInterval(t) }, [])
  return (
    <main className="page"><div className="split">
      <div className="stack"><Camera canEdit={owner} enableRecording={enableRecording} showStageHeader={showStageHeader} />
        <section className="card"><div className="row between"><h3>Today’s alerts</h3><span className={alerts.length ? 'chip warn' : 'chip ok'}>{alerts.length ? `${alerts.length} today` : 'All clear'}</span></div>
          <Alerts list={alerts} empty="No alerts today" /></section></div>
      <div className="stack">
        {serviceScripts}
        {showHandovers && (
          <section className="card"><h3>Bills against served orders</h3><p className="sub">Every order handed over should have a bill soon after.</p>
            {handovers.length ? <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>{handovers.map((h) => <Match key={h.id} h={h} />)}</ul> : <div className="empty">Nothing served yet.</div>}</section>
        )}
      </div></div></main>
  )
}
