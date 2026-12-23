import { useCallback, useEffect, useState } from 'react'
import { GelatoShell } from '../GelatoShell'
import { api, clock, rupees, useEvents, useLive } from '../live'
import { useAction } from '../ui'

type DrawerInfo = {
  open: { amount: number; ts: number; day: string } | null
  close: { amount: number; diff: number } | null
  cash_sales: number
  expected: number
}

export default function ServiceRoutines() {
  const { state, toast } = useLive()
  const { busy, run } = useAction(toast)

  const [drawer, setDrawer] = useState<DrawerInfo | null>(null)
  const [openingCash, setOpeningCash] = useState('')
  const [cashErr, setCashErr] = useState('')

  const loadDrawer = useCallback(() => {
    api<DrawerInfo>('/api/drawer').then(setDrawer).catch(() => {})
  }, [])

  useEffect(loadDrawer, [loadDrawer])
  useEvents((e) => {
    if (e.type === 'changed' || e.type === 'bill') loadDrawer()
  })

  const tick = (kind: 'opening' | 'closing', text: string, done: boolean) =>
    api('/api/checklists/tick', { kind, item: text, done }).catch((e) => toast(e.message, true))

  const opening = state!.checklists.opening
  const closing = state!.checklists.closing
  const openDone = opening.items.filter((i) => i.done).length
  const closeDone = closing.items.filter((i) => i.done).length
  const openingComplete = opening.complete || (opening.items.length > 0 && openDone === opening.items.length)

  const businessDate = new Date(state!.now * 1000).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })

  const saveOpeningCash = () => {
    setCashErr('')
    if (!openingComplete) {
      setCashErr('Complete all Opening Routine tasks first.')
      return
    }
    const trimmed = openingCash.trim()
    if (!trimmed || !/^\d+$/.test(trimmed)) {
      setCashErr('Enter a valid whole-rupee opening cash amount.')
      return
    }
    const amount = Number(trimmed)
    if (!Number.isFinite(amount) || amount < 0) {
      setCashErr('Opening cash cannot be negative.')
      return
    }
    run(async () => {
      const updated = await api<DrawerInfo>('/api/drawer', { kind: 'open', amount, note: '' })
      setDrawer(updated)
      setOpeningCash('')
    }, 'Opening cash recorded')
  }

  return (
    <GelatoShell
      active="/service"
      title="Service & Routines"
      subtitle="Daily opening and closing store checklists and starting physical cash drawer balance."
      actions={
        <div className="row">
          <span className={`g-pill ${openingComplete ? 'pistachio' : 'peach'}`}>
            Opening: {openDone}/{opening.items.length}
          </span>
          <span className={`g-pill ${closing.complete ? 'pistachio' : 'lavender'}`}>
            Closing: {closeDone}/{closing.items.length}
          </span>
        </div>
      }
    >
      <div className="g-two-col">
        {/* Left Column: Opening Routine + Opening Cash immediately below it */}
        <div className="stack" style={{ gap: 20 }}>
          <section className="g-card" style={{ background: 'linear-gradient(180deg, var(--g-surface) 0%, #FAFDF6 100%)' }}>
            <div className="row between">
              <div>
                <h2>Opening Routine</h2>
                <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                  {openDone} of {opening.items.length} done · due by {clock(opening.due)}
                </p>
              </div>
              <span className={`g-pill ${openingComplete ? 'pistachio' : 'peach'}`}>
                {openingComplete ? 'Complete' : 'In Progress'}
              </span>
            </div>
            <div className="meter"><i style={{ width: `${(openDone / Math.max(1, opening.items.length)) * 100}%` }} /></div>
            <div className="stack" style={{ gap: 4 }}>
              {opening.items.map((item) => (
                <label key={item.text} className="g-routine-item">
                  <input type="checkbox" checked={item.done} onChange={(e) => tick('opening', item.text, e.target.checked)} />
                  <span style={{ flex: 1, fontWeight: 600, textDecoration: item.done ? 'line-through' : 'none', opacity: item.done ? 0.65 : 1 }}>
                    {item.text}
                  </span>
                  {item.by && <span className="g-pill pistachio" style={{ fontSize: 11.5 }}>{item.by}</span>}
                </label>
              ))}
            </div>
          </section>

          {/* OPENING CASH — directly below Opening Routine */}
          <section className="g-card" aria-label="Opening Cash" style={{ background: 'linear-gradient(180deg, var(--g-surface) 0%, #FFF9EF 100%)' }}>
            <div className="row between">
              <div>
                <h2 style={{ letterSpacing: '0.02em' }}>OPENING CASH</h2>
                <p className="g-mute" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
                  Enter and confirm the physical cash available in the cash drawer at the beginning of the business day.
                </p>
              </div>
              <span className={`g-pill ${drawer?.open ? 'pistachio' : openingComplete ? 'pink' : 'peach'}`}>
                {drawer?.open ? 'Opening cash recorded' : openingComplete ? 'Ready for entry' : 'Locked until routine done'}
              </span>
            </div>

            {drawer?.open ? (
              <div className="g-drawer-ledger">
                <div className="g-drawer-row">
                  <span className="g-mute">Opening Cash</span>
                  <b className="g-num" style={{ fontSize: 22 }}>{rupees(drawer.open.amount)}</b>
                </div>
                <div className="g-drawer-row">
                  <span className="g-mute">Status</span>
                  <span className="g-pill pistachio">Opening cash recorded</span>
                </div>
                <div className="g-drawer-row">
                  <span className="g-mute">Business date</span>
                  <b className="g-num">{drawer.open.day || businessDate}</b>
                </div>
              </div>
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {!openingComplete && (
                  <div className="g-pill peach" style={{ padding: '9px 12px', borderRadius: 12 }}>
                    Complete all Opening Routine tasks above to unlock Opening Cash entry.
                  </div>
                )}

                <label className="field">
                  Opening cash amount (₹)
                  <input
                    inputMode="numeric"
                    placeholder="e.g. 2000"
                    disabled={!openingComplete || busy || drawer === null}
                    value={openingCash}
                    onChange={(e) => {
                      setCashErr('')
                      setOpeningCash(e.target.value)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        saveOpeningCash()
                      }
                    }}
                  />
                </label>

                {cashErr && (
                  <div className="g-cash-warning" role="alert">
                    {cashErr}
                  </div>
                )}

                <div className="row between">
                  <span className="g-mute" style={{ fontSize: 12.5 }}>
                    Business date: <b className="g-num">{businessDate}</b>
                  </span>
                  <button
                    type="button"
                    className="g-btn primary"
                    disabled={!openingComplete || busy || drawer === null || openingCash.trim() === ''}
                    onClick={saveOpeningCash}
                  >
                    Save Opening Cash
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Closing Routine (unchanged location & functionality) */}
        <section className="g-card" style={{ background: 'linear-gradient(180deg, var(--g-surface) 0%, #FDF7EF 100%)' }}>
          <div className="row between">
            <div>
              <h2>Closing Routine</h2>
              <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                {closeDone} of {closing.items.length} done · due by {clock(closing.due)}
              </p>
            </div>
            <span className={`g-pill ${closing.complete ? 'pistachio' : 'lavender'}`}>
              {closing.complete ? 'Complete' : 'Pending'}
            </span>
          </div>
          <div className="meter"><i style={{ width: `${(closeDone / Math.max(1, closing.items.length)) * 100}%` }} /></div>
          <div className="stack" style={{ gap: 4 }}>
            {closing.items.map((item) => (
              <label key={item.text} className="g-routine-item">
                <input type="checkbox" checked={item.done} onChange={(e) => tick('closing', item.text, e.target.checked)} />
                <span style={{ flex: 1, fontWeight: 600, textDecoration: item.done ? 'line-through' : 'none', opacity: item.done ? 0.65 : 1 }}>
                  {item.text}
                </span>
                {item.by && <span className="g-pill lavender" style={{ fontSize: 11.5 }}>{item.by}</span>}
              </label>
            ))}
          </div>
        </section>
      </div>
    </GelatoShell>
  )
}
