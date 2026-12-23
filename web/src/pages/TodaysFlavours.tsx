import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { GelatoShell } from '../GelatoShell'
import { ScoopArt } from '../art'
import { flavourPhoto, flavourTint } from '../flavourTheme'
import { api, rupees, useEvents, useLive, type Flavour } from '../live'
import { useAction } from '../ui'

const MenuEditor = lazy(() => import('../MenuEditor'))

type Menu = {
  flavours: Flavour[]
  soldout: string[]
  weight: { enabled: boolean; per100g: number }
}

type Filter = 'all' | 'available' | 'soldout' | 'vegan' | 'signature'

function MenuPhoto({ f }: { f: Flavour }) {
  const [fallback, setFallback] = useState(false)
  if (fallback) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
        <ScoopArt color={f.color} id={f.id} size={76} />
      </div>
    )
  }
  return <img src={flavourPhoto(f)} alt={f.name} loading="lazy" onError={() => setFallback(true)} />
}

export default function TodaysFlavours() {
  const { pub, toast } = useLive()
  const { busy, run } = useAction(toast)
  const owner = pub!.user!.role === 'owner'

  const [menu, setMenu] = useState<Menu | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(false)

  const loadMenu = () => { api<Menu>('/api/menu').then(setMenu).catch(() => {}) }
  useEffect(() => { loadMenu() }, [])
  useEvents((e) => { if (e.type === 'changed') loadMenu() })

  const toggleSoldOut = (id: string) =>
    run(async () => {
      if (!menu) return
      const next = menu.soldout.includes(id)
        ? menu.soldout.filter((x) => x !== id)
        : [...menu.soldout, id]
      await api('/api/menu/soldout', { ids: next }, 'PUT')
      loadMenu()
    })

  const items = useMemo(() => {
    if (!menu) return []
    const q = query.trim().toLowerCase()
    return menu.flavours.filter((f) => {
      const out = menu.soldout.includes(f.id)
      if (filter === 'available' && out) return false
      if (filter === 'soldout' && !out) return false
      if (filter === 'vegan' && !f.vegan) return false
      if (filter === 'signature' && !f.signature) return false
      if (q && !f.name.toLowerCase().includes(q) && !f.note.toLowerCase().includes(q)) return false
      return true
    })
  }, [menu, filter, query])

  return (
    <GelatoShell
      active="/flavours"
      title="Today's Flavours"
      subtitle="Our curated parlour catalogue — tasting notes, pricing, allergens, and live availability."
      actions={
        <div className="row" style={{ gap: 10 }}>
          {!editing && (
            <input
              style={{ width: 210 }}
              placeholder="Filter by flavour or note…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {owner && (
            <button
              type="button"
              className={`g-btn ${editing ? 'peach' : 'primary'}`}
              onClick={() => setEditing((v) => !v)}
            >
              {editing ? '← Back to Parlour Menu' : 'Edit Menu & Allergens'}
            </button>
          )}
        </div>
      }
    >
      {editing && owner ? (
        <Suspense fallback={<div className="g-card">Loading menu editor…</div>}>
          <MenuEditor />
        </Suspense>
      ) : !menu ? (
        <div className="g-card">Loading today's flavours…</div>
      ) : (
        <div className="stack" style={{ gap: 18 }}>
          <div className="row between">
            <div className="g-seg" role="group" aria-label="Flavour filter">
              {(
                [
                  ['all', `All (${menu.flavours.length})`],
                  ['available', `Available (${menu.flavours.length - menu.soldout.length})`],
                  ['soldout', `Sold out (${menu.soldout.length})`],
                  ['vegan', 'Dairy-free'],
                  ['signature', 'House Signatures'],
                ] as [Filter, string][]
              ).map(([k, label]) => (
                <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="g-menu-grid">
            {items.map((f) => {
              const out = menu.soldout.includes(f.id)
              const tint = flavourTint(f)
              return (
                <article
                  key={f.id}
                  className={`g-menu-card${out ? ' soldout' : ''}`}
                  style={{ ['--fl-bg' as string]: tint.bg }}
                >
                  <div className="g-menu-photo-wrap">
                    <MenuPhoto f={f} />
                  </div>

                  <div className="row between" style={{ alignItems: 'flex-start', gap: 10 }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 18 }}>{f.name}</h3>
                      {f.note && (
                        <p className="g-mute" style={{ margin: '4px 0 0', fontSize: 13.5 }}>
                          {f.note}
                        </p>
                      )}
                    </div>
                    <span className="g-flavour-price">{rupees(f.price)}</span>
                  </div>

                  <div className="row" style={{ gap: 6 }}>
                    <span className={`g-pill ${out ? 'danger' : 'pistachio'}`}>
                      {out ? 'Sold out' : 'Available'}
                    </span>
                    {f.vegan && <span className="g-pill pistachio">Dairy-free</span>}
                    {f.signature && <span className="g-pill peach">Signature</span>}
                    {menu.weight.enabled && (f.per100g ?? 0) > 0 && (
                      <span className="g-pill lavender g-num">{rupees(f.per100g!)} / 100 g</span>
                    )}
                  </div>

                  <div className="row between" style={{ paddingTop: 6, borderTop: '1px solid rgba(101, 72, 61, 0.1)' }}>
                    <span className="g-mute" style={{ fontSize: 12 }}>
                      {f.allergens.length ? `Contains: ${f.allergens.join(', ')}` : 'No listed allergens'}
                    </span>
                    <button
                      type="button"
                      className={`g-btn sm ${out ? 'pistachio' : ''}`}
                      disabled={busy}
                      onClick={() => toggleSoldOut(f.id)}
                    >
                      {out ? 'Mark available' : 'Mark sold out'}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      )}
    </GelatoShell>
  )
}
