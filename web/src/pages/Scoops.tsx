import { useEffect, useMemo, useRef, useState } from 'react'
import { GelatoShell } from '../GelatoShell'
import { ScoopArt } from '../art'
import { flavourPhoto, flavourTint } from '../flavourTheme'
import { api, rupees, useEvents, useLive, type Flavour } from '../live'
import { Modal, useAction } from '../ui'

type WeightCfg = { enabled: boolean; per100g: number; min_g: number; max_g: number; tare_g: number }
type Menu = {
  flavours: Flavour[]
  containers: Record<string, { name: string; price: number }>
  soldout: string[]
  weight: WeightCfg
  cash: { big_note: number; senior_mode: boolean }
}
type Line = {
  key: string
  flavour: Flavour
  scoops: 1 | 2 | 3
  container: string
  qty: number
  weigh?: { flavours: Flavour[]; grams: number }
}
type Done = {
  id: number
  bill_no: string
  total: number
  change: number | null
  tendered: number | null
  drawer_before?: number
  drawer_after?: number
  whatsapp_queued: boolean
  wa_link: string | null
  phone: string
}

const newTxRef = () => `tx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

const SIZE = ['', 'Single', 'Double', 'Triple']
const NOTES = [500, 200, 100, 50, 20, 10, 5, 2, 1]
const giveBack = (n: number) =>
  NOTES.reduce<string[]>((out, d) => {
    const k = Math.floor(n / d)
    n -= k * d
    return k ? [...out, `${k} × ₹${d}`] : out
  }, []).join(' + ')

const netGrams = (grams: number, m: Menu) => grams - m.weight.tare_g
const weighRate = (fl: Flavour[], m: Menu) => Math.max(m.weight.per100g, ...fl.map((f) => f.per100g || 0))
const weighPrice = (fl: Flavour[], grams: number, m: Menu) =>
  Math.max(1, Math.round((Math.max(...fl.map((f) => f.per100g || m.weight.per100g)) * netGrams(grams, m)) / 100))

const linePrice = (l: Line, m: Menu) =>
  l.weigh ? weighPrice(l.weigh.flavours, l.weigh.grams, m) : l.flavour.price * l.scoops + m.containers[l.container].price

const lineLabel = (l: Line, m: Menu) =>
  l.weigh
    ? `${l.weigh.flavours.map((f) => f.name).join(' + ')}, by weight, ${netGrams(l.weigh.grams, m)} g`
    : `${l.flavour.name}, ${SIZE[l.scoops].toLowerCase()}, ${m.containers[l.container].name.toLowerCase()}`

const itemBody = (l: Line, m: Menu) =>
  l.weigh
    ? { label: lineLabel(l, m), price: linePrice(l, m), qty: 1, flavours: l.weigh.flavours.map((f) => f.id), grams: l.weigh.grams }
    : { label: lineLabel(l, m), price: linePrice(l, m), qty: l.qty, flavours: Array(l.scoops).fill(l.flavour.id) }

function FlavourThumb({ f }: { f: Flavour }) {
  const [fallback, setFallback] = useState(false)
  if (fallback) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
        <ScoopArt color={f.color} id={f.id} size={68} />
      </div>
    )
  }
  return (
    <img
      src={flavourPhoto(f)}
      alt={f.name}
      className="g-flavour-photo"
      loading="lazy"
      onError={() => setFallback(true)}
    />
  )
}

export default function Scoops() {
  const { pub, toast } = useLive()
  const { busy, run } = useAction(toast)

  const [menu, setMenu] = useState<Menu | null>(null)
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<'scoops' | 'weight'>('scoops')
  const [lines, setLines] = useState<Line[]>([])
  const [mix, setMix] = useState<Flavour[]>([])
  const [grams, setGrams] = useState('')
  const [pay, setPay] = useState<'cash' | 'upi' | 'card' | ''>('')
  const [upiModalOpen, setUpiModalOpen] = useState(false)
  const [upiStatus, setUpiStatus] = useState<'awaiting' | 'confirmed' | 'cancelled'>('awaiting')
  const [phone, setPhone] = useState('')
  const [given, setGiven] = useState('')
  const [done, setDone] = useState<Done | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const txRef = useRef(newTxRef())
  const chargingRef = useRef(false)
  const autoTimerRef = useRef<number>(0)

  const loadMenu = () => { api<Menu>('/api/menu').then(setMenu).catch(() => {}) }
  useEffect(() => { loadMenu() }, [])
  useEvents((e) => { if (e.type === 'changed') loadMenu() })

  const filtered = useMemo(() => {
    if (!menu) return []
    const q = query.trim().toLowerCase()
    return q ? menu.flavours.filter((f) => f.name.toLowerCase().includes(q) || f.note.toLowerCase().includes(q)) : menu.flavours
  }, [menu, query])

  const selectedScoopIds = useMemo(
    () => new Set(lines.filter((l) => !l.weigh).map((l) => l.flavour.id)),
    [lines],
  )
  const selectedWeightIds = useMemo(() => new Set(mix.map((f) => f.id)), [mix])

  const toggleFlavour = (f: Flavour) => {
    if (!menu || menu.soldout.includes(f.id)) return
    setDone(null)
    if (mode === 'weight') {
      setMix((cur) => (cur.some((x) => x.id === f.id) ? cur.filter((x) => x.id !== f.id) : cur.length < 4 ? [...cur, f] : cur))
      return
    }
    setLines((cur) => {
      const existing = cur.find((l) => !l.weigh && l.flavour.id === f.id)
      if (existing) return cur.filter((l) => l.flavour.id !== f.id || !!l.weigh)
      const defaultContainer = menu.containers.cup ? 'cup' : Object.keys(menu.containers)[0]
      return [...cur, { key: Math.random().toString(36).slice(2), flavour: f, scoops: 1, container: defaultContainer, qty: 1 }]
    })
  }

  const editLine = (key: string, patch: Partial<Line>) =>
    setLines((cur) => cur.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const resetAll = () => {
    clearTimeout(autoTimerRef.current)
    chargingRef.current = false
    txRef.current = newTxRef()
    setLines([])
    setMix([])
    setGrams('')
    setPay('')
    setUpiModalOpen(false)
    setUpiStatus('awaiting')
    setPhone('')
    setGiven('')
    setDone(null)
    setDrawerOpen(false)
  }

  const gross = menu ? lines.reduce((sum, l) => sum + linePrice(l, menu) * l.qty, 0) : 0
  const tax = pub!.tax
  const gst = tax.inclusive ? gross - gross / (1 + tax.rate / 100) : (gross * tax.rate) / 100
  const total = tax.inclusive ? gross : Math.round(gross + gst)

  const netG = menu && grams ? netGrams(+grams, menu) : 0
  const validWeight = !!menu && !!grams && netG >= menu.weight.min_g && netG <= menu.weight.max_g
  const activeRate = menu ? weighRate(mix, menu) : 0

  const addWeighedTub = () => {
    if (!menu || !mix.length || !validWeight) return
    setLines((cur) => [
      ...cur,
      { key: Math.random().toString(36).slice(2), flavour: mix[0], scoops: 1, container: 'cup', qty: 1, weigh: { flavours: mix, grams: +grams } },
    ])
    setMix([])
    setGrams('')
  }

  const showPreview = () =>
    run(async () => {
      if (!menu) return
      const r = await api<{ html: string }>('/api/bills/preview', {
        payment: pay || 'cash',
        phone: phone || null,
        items: lines.map((l) => itemBody(l, menu)),
      })
      setPreview(r.html)
    })

  const completeSale = async (cashAmount?: number) => {
    if (!menu || !lines.length || !pay || chargingRef.current || done) return
    const cashVal = cashAmount ?? (given !== '' ? +given : undefined)
    if (pay === 'cash') {
      if (cashVal === undefined || Number.isNaN(cashVal) || cashVal < total) return
    }
    chargingRef.current = true
    clearTimeout(autoTimerRef.current)
    const r = await run(async () => {
      const req: Record<string, unknown> = {
        payment: pay,
        phone: phone || null,
        items: lines.map((l) => itemBody(l, menu)),
        client_ref: txRef.current,
      }
      if (pay === 'cash' && cashVal !== undefined) req.tendered = cashVal
      const res = await api<Done>('/api/bills', req)
      setDone({ ...res, phone })
      if (pay === 'upi') {
        setUpiStatus('confirmed')
        setUpiModalOpen(false)
      }
      if (pay === 'cash') setDrawerOpen(true)
      else scrollTo({ top: 0, behavior: 'smooth' })
      return res
    })
    if (!r) chargingRef.current = false
  }

  // Auto-trigger Cash Drawer pop-up once a valid Cash Given >= total is typed
  useEffect(() => {
    clearTimeout(autoTimerRef.current)
    if (pay !== 'cash' || done || !lines.length || !total || given === '') return
    const val = +given
    if (val < total) return
    autoTimerRef.current = window.setTimeout(() => {
      completeSale(val)
    }, 650)
    return () => clearTimeout(autoTimerRef.current)
  }, [pay, given, total, done, lines.length])

  const charge = () => completeSale()

  return (
    <GelatoShell
      active="/scoops"
      title="Let's Get Scooping!"
      subtitle="Choose your favourite flavours to get started."
      actions={
        <div className="row" style={{ gap: 10 }}>
          <input
            style={{ width: 210 }}
            placeholder="Search flavours…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search flavours"
          />
          {menu?.weight.enabled && (
            <div className="g-seg" role="group" aria-label="Order mode">
              <button className={mode === 'scoops' ? 'on' : ''} onClick={() => setMode('scoops')}>Scoops</button>
              <button className={mode === 'weight' ? 'on' : ''} onClick={() => setMode('weight')}>By Weight</button>
            </div>
          )}
        </div>
      }
    >
      {!menu ? (
        <div className="g-card">Loading flavours…</div>
      ) : (
        <div className="g-scoops-layout">
          {/* Left: Flavour Grid (independent scroll pane) */}
          <div className="g-scoops-flavours stack" style={{ gap: 14 }}>
            <div className="row between">
              <div className="row" style={{ gap: 8 }}>
                <span className="g-pill pink">
                  {mode === 'weight' ? `Tub mix: ${mix.length}/4 flavours` : `${selectedScoopIds.size} selected`}
                </span>
                <span className="g-pill pistachio">{menu.flavours.length - menu.soldout.length} available today</span>
              </div>
              {(lines.length > 0 || mix.length > 0) && (
                <button className="g-btn sm" onClick={resetAll}>Clear selection</button>
              )}
            </div>

            <div className="g-scoops-grid">
              {filtered.map((f) => {
                const soldOut = menu.soldout.includes(f.id)
                const isSelected = mode === 'weight' ? selectedWeightIds.has(f.id) : selectedScoopIds.has(f.id)
                const scoopCount = lines.filter((l) => !l.weigh && l.flavour.id === f.id).reduce((s, l) => s + l.qty, 0)
                const tint = flavourTint(f)
                return (
                  <button
                    key={f.id}
                    type="button"
                    disabled={soldOut}
                    aria-pressed={isSelected}
                    className={`g-flavour-card${isSelected ? ' selected' : ''}`}
                    style={{
                      ['--fl-bg' as string]: tint.bg,
                      ['--fl-selected' as string]: tint.selectedBg,
                      ['--fl-border' as string]: tint.border,
                      ['--fl-accent' as string]: tint.accent,
                    }}
                    onClick={() => toggleFlavour(f)}
                  >
                    <div className="g-flavour-photo-wrap">
                      <FlavourThumb f={f} />
                      {soldOut && <span className="g-soldout-badge">Sold out</span>}
                      {isSelected && (
                        <span className="g-selected-badge">
                          ✓ Selected{scoopCount > 1 ? ` · ${scoopCount}` : ''}
                        </span>
                      )}
                    </div>
                    <div className="g-flavour-meta">
                      <span className="g-flavour-name">{f.name}</span>
                      <span className="g-flavour-price">
                        {mode === 'weight' ? rupees(f.per100g || menu.weight.per100g) : rupees(f.price)}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Right: Integrated Scale Panel + Order Summary */}
          <aside className="g-order-sidebar">
            {menu.weight.enabled && (
              <section className="g-scale-panel" aria-label="Digital scale">
                <div className="row between">
                  <div>
                    <h3 style={{ margin: 0, fontSize: 17 }}>Digital Scale</h3>
                    <span className="g-mute" style={{ fontSize: 12.5 }}>
                      Tare {menu.weight.tare_g} g · {rupees(activeRate)} / 100 g
                    </span>
                  </div>
                  <span className="g-pill pistachio">Scale Ready</span>
                </div>

                <div className="g-scale-readout">
                  <div>
                    <span className="g-scale-weight">{grams ? `${grams} g` : '0 g'}</span>
                    <div className="g-mute" style={{ fontSize: 12, marginTop: 2 }}>
                      {grams ? `Net weight: ${netG} g` : `Range ${menu.weight.min_g}–${menu.weight.max_g} g`}
                    </div>
                  </div>
                  {grams && mix.length > 0 && validWeight && (
                    <span className="g-pill pink g-num">{rupees(weighPrice(mix, +grams, menu))}</span>
                  )}
                </div>

                <div className="row" style={{ gap: 6 }}>
                  <input
                    style={{ width: 140 }}
                    inputMode="numeric"
                    placeholder="Weight (g)"
                    value={grams}
                    onChange={(e) => {
                      setGrams(e.target.value.replace(/\D/g, '').slice(0, 5))
                      if (mode !== 'weight') setMode('weight')
                    }}
                  />
                  {[100, 250, 500, 1000].map((g) => (
                    <button
                      key={g}
                      type="button"
                      className="g-btn sm"
                      onClick={() => {
                        setGrams(String(g + menu.weight.tare_g))
                        if (mode !== 'weight') setMode('weight')
                      }}
                    >
                      {g} g
                    </button>
                  ))}
                </div>

                {grams !== '' && !validWeight && (
                  <p className="error" style={{ margin: 0, fontSize: 13 }}>
                    Net weight must be {menu.weight.min_g} to {menu.weight.max_g} g.
                  </p>
                )}

                {mode === 'weight' && (
                  <button
                    type="button"
                    className="g-btn primary"
                    disabled={!mix.length || !validWeight}
                    onClick={addWeighedTub}
                  >
                    {mix.length && validWeight
                      ? `Add Tub (${mix.map((x) => x.name).join(' + ')}) · ${rupees(weighPrice(mix, +grams, menu))}`
                      : 'Select 1–4 flavours & weigh tub'}
                  </button>
                )}
              </section>
            )}

            {done ? (
              <section className="g-card" style={{ textAlign: 'center', justifyItems: 'center', padding: '28px 20px' }}>
                <span className="g-pill pistachio" style={{ fontSize: 14, padding: '6px 14px' }}>✓ Payment recorded</span>
                <h2 className="g-num" style={{ fontSize: 32, margin: '4px 0 0' }}>{rupees(done.total)}</h2>
                <p className="g-mute g-num" style={{ margin: 0 }}>{done.bill_no}</p>
                {done.change ? (
                  <div className="g-pill peach" style={{ display: 'grid', padding: '10px 16px', borderRadius: 14, width: '100%' }}>
                    <span style={{ fontSize: 12 }}>Change to give back</span>
                    <b className="g-num" style={{ fontSize: 24 }}>{rupees(done.change)}</b>
                    <small>{giveBack(done.change)}</small>
                  </div>
                ) : null}
                <div className="row" style={{ justifyContent: 'center' }}>
                  {done.tendered != null && (
                    <button type="button" className="g-btn pistachio" onClick={() => setDrawerOpen(true)}>
                      Cash Drawer Summary
                    </button>
                  )}
                  <button className="g-btn" onClick={() => window.open(`/api/bills/${done.id}/receipt?print=true`, '_blank', 'width=420,height=640')}>
                    Print bill
                  </button>
                  {done.whatsapp_queued ? (
                    <span className="g-pill pistachio">WhatsApp queued</span>
                  ) : done.wa_link ? (
                    <a className="g-btn" href={done.wa_link} target="_blank" rel="noreferrer">Send on WhatsApp</a>
                  ) : null}
                </div>
                {!done.whatsapp_queued && !done.wa_link && (
                  <div className="row" style={{ width: '100%' }}>
                    <input
                      style={{ flex: 1 }}
                      placeholder="Customer mobile number"
                      inputMode="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                    <button
                      className="g-btn sm"
                      disabled={busy || phone.replace(/\D/g, '').length < 10}
                      onClick={() =>
                        run(async () => {
                          const r = await api(`/api/bills/${done.id}/phone`, { phone })
                          setDone({ ...done, whatsapp_queued: r.whatsapp_queued, wa_link: r.wa_link })
                        }, 'Number saved')
                      }
                    >
                      Send bill
                    </button>
                  </div>
                )}
                <button className="g-btn primary lg" style={{ width: '100%' }} onClick={resetAll}>Start New Sale</button>
              </section>
            ) : (
              <section className="g-card" aria-label="Order summary">
                <div className="row between">
                  <h3>Order Summary</h3>
                  <span className="g-pill lavender g-num">{lines.length} {lines.length === 1 ? 'item' : 'items'}</span>
                </div>

                {!lines.length ? (
                  <div style={{ padding: '18px 8px', textAlign: 'center', color: 'var(--g-cocoa-soft)' }}>
                    <p style={{ margin: 0, fontWeight: 700, color: 'var(--g-cocoa)' }}>No scoops added yet</p>
                    <p style={{ margin: '4px 0 0', fontSize: 13.5 }}>
                      {mode === 'weight'
                        ? 'Pick up to 4 flavours on the left, enter the scale reading above, and tap Add Tub.'
                        : 'Click any flavour card on the left to select it into this order.'}
                    </p>
                  </div>
                ) : (
                  <>
                    <div>
                      {lines.map((l) => (
                        <div key={l.key} className="g-order-line">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 14.5 }}>{l.weigh ? lineLabel(l, menu) : l.flavour.name}</div>
                            {!l.weigh && (
                              <div className="row" style={{ gap: 6, marginTop: 6 }}>
                                <select
                                  style={{ width: 'auto', padding: '4px 8px', fontSize: 12.5 }}
                                  value={l.scoops}
                                  onChange={(e) => editLine(l.key, { scoops: +e.target.value as 1 | 2 | 3 })}
                                >
                                  <option value={1}>Single</option>
                                  <option value={2}>Double</option>
                                  <option value={3}>Triple</option>
                                </select>
                                <select
                                  style={{ width: 'auto', padding: '4px 8px', fontSize: 12.5 }}
                                  value={l.container}
                                  onChange={(e) => editLine(l.key, { container: e.target.value })}
                                >
                                  {Object.entries(menu.containers).map(([k, c]) => (
                                    <option key={k} value={k}>
                                      {c.name}{c.price ? ` +₹${c.price}` : ''}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>
                          <span className="qty">
                            <button
                              aria-label="Fewer"
                              onClick={() =>
                                l.qty > 1
                                  ? editLine(l.key, { qty: l.qty - 1 })
                                  : setLines((cur) => cur.filter((x) => x.key !== l.key))
                              }
                            >
                              −
                            </button>
                            <b className="g-num" style={{ minWidth: 20, textAlign: 'center' }}>{l.qty}</b>
                            <button aria-label="More" onClick={() => editLine(l.key, { qty: l.qty + 1 })}>+</button>
                          </span>
                          <b className="g-num" style={{ fontSize: 15 }}>{rupees(linePrice(l, menu) * l.qty)}</b>
                        </div>
                      ))}
                    </div>

                    <div className="stack" style={{ gap: 4, fontSize: 14 }}>
                      <div className="row between g-mute">
                        <span>{tax.inclusive ? 'Includes GST' : 'GST'} ({tax.rate}%)</span>
                        <span className="g-num">₹{gst.toFixed(2)}</span>
                      </div>
                      <div className="row between" style={{ fontSize: 26, fontWeight: 800, paddingTop: 4 }}>
                        <span className="g-serif">Total</span>
                        <span className="g-num">{rupees(total)}</span>
                      </div>
                    </div>

                    <div className="pay" role="group" aria-label="Payment method">
                      {(['cash', 'upi', 'card'] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`g-btn${pay === p ? ' primary' : ''}`}
                          aria-pressed={pay === p}
                          onClick={() => {
                            setPay(p)
                            if (p === 'upi') {
                              setUpiStatus('awaiting')
                              setUpiModalOpen(true)
                            } else {
                              setUpiModalOpen(false)
                            }
                          }}
                        >
                          {p === 'upi' ? 'UPI' : p[0].toUpperCase() + p.slice(1)}
                        </button>
                      ))}
                    </div>

                    {pay === 'cash' && (
                      <div className="stack" style={{ padding: 12, borderRadius: 14, background: 'var(--g-cream)', border: '1px solid var(--g-border)' }}>
                        <label className="field">
                          Cash Given (₹)
                          <input
                            inputMode="numeric"
                            placeholder={`Enter ₹${total} or more`}
                            value={given}
                            onChange={(e) => setGiven(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            onKeyDown={(e) => { if (e.key === 'Enter' && given !== '' && +given >= total) { e.preventDefault(); completeSale(+given) } }}
                          />
                        </label>
                        <div className="row" style={{ gap: 6 }}>
                          <button type="button" className="g-btn sm" onClick={() => { setGiven(String(total)); completeSale(total) }}>Exact</button>
                          {[50, 100, 200, 500, 1000, 2000].filter((n) => n >= total).slice(0, 3).map((n) => (
                            <button key={n} type="button" className="g-btn sm" onClick={() => { setGiven(String(n)); completeSale(n) }}>₹{n}</button>
                          ))}
                        </div>
                        {given !== '' && +given < total && (
                          <div className="g-cash-warning" role="alert">
                            Insufficient cash: ₹{total - +given} short of {rupees(total)} bill total. Payment not completed.
                          </div>
                        )}
                        {given !== '' && +given >= total && (
                          <div className="g-pill pistachio" style={{ justifyContent: 'space-between', padding: '8px 12px', borderRadius: 12 }}>
                            <span>Change to return: <strong className="g-num">{rupees(+given - total)}</strong></span>
                            {+given > total && <small>{giveBack(+given - total)}</small>}
                          </div>
                        )}
                      </div>
                    )}

                    {pay === 'upi' && (
                      <div
                        className="stack"
                        aria-label="UPI Payment Summary"
                        style={{
                          background: 'var(--g-cream)',
                          padding: 14,
                          borderRadius: 16,
                          border: '1px solid var(--g-border)',
                          gap: 10,
                          alignItems: 'center',
                          textAlign: 'center',
                        }}
                      >
                        <div className="row between" style={{ width: '100%' }}>
                          <span className="g-pill pink">Scan & Pay Using UPI</span>
                          <span className={`g-pill ${upiStatus === 'confirmed' ? 'pistachio' : upiStatus === 'cancelled' ? 'danger' : 'peach'}`}>
                            {upiStatus === 'confirmed' ? 'Payment Confirmed' : upiStatus === 'cancelled' ? 'Payment Cancelled' : 'Awaiting Payment'}
                          </span>
                        </div>
                        <img
                          src="/upi-qr.png"
                          alt="UPI QR code"
                          style={{
                            width: 190,
                            height: 190,
                            objectFit: 'contain',
                            borderRadius: 14,
                            background: '#fff',
                            padding: 6,
                            border: '1.5px solid var(--g-border)',
                          }}
                        />
                        <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--g-cocoa-deep)' }}>
                          Amount to Pay: <span className="g-num">{rupees(total)}</span>
                        </div>
                        <p className="g-mute" style={{ fontSize: 12.5, margin: 0 }}>
                          After completing the payment, confirm the transaction with the cashier.
                        </p>
                        <button
                          type="button"
                          className="g-btn sm"
                          onClick={() => {
                            setUpiStatus('awaiting')
                            setUpiModalOpen(true)
                          }}
                        >
                          Open Larger QR View
                        </button>
                      </div>
                    )}

                    <label className="field">
                      Bill on WhatsApp (optional)
                      <input inputMode="tel" placeholder="Customer mobile number" value={phone} onChange={(e) => setPhone(e.target.value)} />
                    </label>

                    <div className="row">
                      <button
                        type="button"
                        className="g-btn primary lg"
                        style={{ flex: 1 }}
                        disabled={!pay || busy || !total || (pay === 'cash' && (given === '' || +given < total))}
                        onClick={charge}
                      >
                        {pay === 'upi' ? `Confirm Payment Received · ${rupees(total)}` : pay === 'cash' ? (given === '' ? 'Enter Cash Given above' : +given < total ? `Insufficient cash (₹${total - +given} short)` : `Complete Cash Sale · ${rupees(total)}`) : pay ? `Charge ${rupees(total)}` : 'Select payment method'}
                      </button>
                      <button type="button" className="g-btn" disabled={busy} onClick={showPreview}>Preview</button>
                    </div>
                  </>
                )}
              </section>
            )}
          </aside>
        </div>
      )}

      <Modal
        open={upiModalOpen && pay === 'upi' && !done && total > 0}
        onClose={() => {
          setUpiModalOpen(false)
          setUpiStatus('cancelled')
        }}
      >
        <div className="stack" style={{ gap: 14, alignItems: 'center', textAlign: 'center', padding: '4px 2px' }}>
          <div className="row between" style={{ width: '100%' }}>
            <span className="g-pill peach">Awaiting Payment</span>
            <span className="g-mute" style={{ fontSize: 12.5 }}>Static UPI QR</span>
          </div>

          <div>
            <h2 style={{ margin: 0, fontSize: 24 }}>Scan & Pay Using UPI</h2>
            <p className="g-mute" style={{ margin: '6px 0 0', fontSize: 13.5 }}>
              Open any UPI application and scan the QR code to complete your payment.
            </p>
          </div>

          <div
            style={{
              background: '#fff',
              padding: 12,
              borderRadius: 20,
              border: '1.5px solid var(--g-border)',
              boxShadow: 'var(--g-shadow)',
            }}
          >
            <img
              src="/upi-qr.png"
              alt="UPI QR code for payment"
              style={{
                width: 248,
                height: 248,
                display: 'block',
                objectFit: 'contain',
              }}
            />
          </div>

          <div
            className="g-pill pink"
            style={{
              padding: '10px 22px',
              borderRadius: 16,
              fontSize: 20,
              fontWeight: 800,
              color: 'var(--g-cocoa-deep)',
            }}
          >
            Amount to Pay: <span className="g-num">{rupees(total)}</span>
          </div>

          <p className="g-mute" style={{ margin: 0, fontSize: 13 }}>
            After completing the payment, confirm the transaction with the cashier.
          </p>

          <div className="row" style={{ width: '100%', gap: 10, marginTop: 4 }}>
            <button
              type="button"
              className="g-btn"
              style={{ flex: 1 }}
              onClick={() => {
                setUpiModalOpen(false)
                setUpiStatus('cancelled')
              }}
            >
              Back to Checkout
            </button>
            <button
              type="button"
              className="g-btn primary"
              style={{ flex: 1 }}
              disabled={busy}
              onClick={charge}
            >
              Confirm Payment Received · {rupees(total)}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={drawerOpen && !!done} onClose={() => setDrawerOpen(false)}>
        {done && (
          <div className="g-drawer-modal">
            <div className="row between">
              <span className="g-pill pistachio">✓ Cash Transaction Recorded</span>
              <span className="g-mute g-num" style={{ fontSize: 13 }}>{done.bill_no}</span>
            </div>

            <h2 style={{ margin: 0, fontSize: 24 }}>Cash Drawer Update</h2>

            <div className="g-change-highlight">
              <span style={{ fontSize: 13, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--g-cocoa-soft)' }}>
                Change to Return (Cash Given − Bill Total)
              </span>
              <b>{rupees(done.change ?? 0)}</b>
              {(done.change ?? 0) > 0 ? (
                <span className="g-mute" style={{ fontSize: 13 }}>{giveBack(done.change!)}</span>
              ) : (
                <span className="g-mute" style={{ fontSize: 13 }}>Exact cash received — no change due</span>
              )}
            </div>

            <div className="g-drawer-ledger">
              <div className="g-drawer-row">
                <span className="g-mute">Bill Total</span>
                <b className="g-num">{rupees(done.total)}</b>
              </div>
              <div className="g-drawer-row">
                <span className="g-mute">Cash Received (Given)</span>
                <b className="g-num">{rupees(done.tendered ?? done.total)}</b>
              </div>
              <div className="g-drawer-row">
                <span className="g-mute">Previous Cash Drawer Balance</span>
                <b className="g-num">{rupees(done.drawer_before ?? 0)}</b>
              </div>
              <div className="g-drawer-row">
                <span className="g-mute">Net Added to Drawer (Received − Change)</span>
                <b className="g-num">+{rupees(done.total)}</b>
              </div>
              <div className="g-drawer-row total">
                <span>Updated Cash Drawer Balance</span>
                <span className="g-num">{rupees(done.drawer_after ?? done.total)}</span>
              </div>
            </div>

            <div className="row end" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="g-btn"
                onClick={() => window.open(`/api/bills/${done.id}/receipt?print=true`, '_blank', 'width=420,height=640')}
              >
                Print Receipt
              </button>
              <button type="button" className="g-btn primary" onClick={() => setDrawerOpen(false)}>
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={preview !== null} onClose={() => setPreview(null)}>
        <h3>Bill preview</h3>
        <p className="mute">Nothing is saved or charged yet.</p>
        <iframe title="Bill preview" srcDoc={preview ?? ''} style={{ width: '100%', height: 360, border: '1px solid var(--g-border)', borderRadius: 12, background: '#fff' }} />
        <div className="row end"><button className="g-btn primary" onClick={() => setPreview(null)}>Looks good</button></div>
      </Modal>
    </GelatoShell>
  )
}
