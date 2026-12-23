import { useCallback, useEffect, useMemo, useState } from 'react'
import { GelatoShell } from '../GelatoShell'
import { ScoopArt } from '../art'
import { flavourPhoto, flavourTint } from '../flavourTheme'
import { api, rupees, useEvents, useLive } from '../live'
import { useAction } from '../ui'

type Branch = { id: number; code: string; name: string; address: string; is_primary: number }

type StockItem = {
  id: string
  name: string
  image: string | null
  color: string
  price: number
  category: string
  quantity: number
  unit: string
  min_threshold: number
  manual_unavailable: boolean
  status: 'available' | 'low_stock' | 'unavailable'
  updated_ts: number | null
}

type StockResponse = {
  branches: Branch[]
  selected: Branch
  summary: { total: number; available: number; low_stock: number; unavailable: number }
  items: StockItem[]
}

type FilterKind = 'all' | 'available' | 'low_stock' | 'unavailable'

const STATUS_META: Record<StockItem['status'], { label: string; cls: string }> = {
  available: { label: 'Available', cls: 'pistachio' },
  low_stock: { label: 'Low Stock', cls: 'peach' },
  unavailable: { label: 'Unavailable', cls: 'danger' },
}

function StockThumb({ item }: { item: StockItem }) {
  const [fallback, setFallback] = useState(false)
  if (fallback) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
        <ScoopArt color={item.color} id={item.id} size={54} />
      </div>
    )
  }
  return (
    <img
      src={flavourPhoto({ id: item.id, image: item.image })}
      alt={item.name}
      className="g-owner-stock-photo"
      loading="lazy"
      onError={() => setFallback(true)}
    />
  )
}

export default function StockFlavours() {
  const { toast } = useLive()
  const { busy, run } = useAction(toast)

  const [branchId, setBranchId] = useState<string>(() => {
    const saved = sessionStorage.getItem('owner_branch') || '1'
    return saved === 'all' ? '1' : saved
  })
  const [data, setData] = useState<StockResponse | null>(null)
  const [filter, setFilter] = useState<FilterKind>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [draftQty, setDraftQty] = useState<Record<string, string>>({})
  const [draftMin, setDraftMin] = useState<Record<string, string>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [loadErr, setLoadErr] = useState('')

  const load = useCallback(() => {
    api<StockResponse>(`/api/owner/stock?branch=${encodeURIComponent(branchId)}`)
      .then((res) => {
        setLoadErr('')
        setData(res)
        setDraftQty((prev) => {
          const next = { ...prev }
          for (const it of res.items) next[it.id] = String(it.quantity)
          return next
        })
        setDraftMin((prev) => {
          const next = { ...prev }
          for (const it of res.items) next[it.id] = String(it.min_threshold)
          return next
        })
      })
      .catch((err) => {
        setLoadErr((err as Error).message || 'Could not load branch stock.')
      })
  }, [branchId])

  useEffect(load, [load])
  useEvents((e) => {
    if (e.type === 'changed' || e.type === 'reset') load()
  })

  const selectBranch = (val: string) => {
    sessionStorage.setItem('owner_branch', val)
    setBranchId(val)
  }

  const updateStock = (
    item: StockItem,
    patch: { quantity?: number; min_threshold?: number; manual_unavailable?: boolean },
    msg: string,
  ) =>
    run(async () => {
      await api(`/api/owner/stock/${item.id}`, { branch_id: data?.selected.id ?? Number(branchId), ...patch }, 'PUT')
      load()
    }, msg)

  const categories = useMemo(() => {
    if (!data) return []
    return Array.from(new Set(data.items.map((it) => it.category))).sort((a, b) => a.localeCompare(b))
  }, [data])

  const filtered = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    return data.items.filter((it) => {
      if (filter !== 'all' && it.status !== filter) return false
      if (categoryFilter !== 'all' && it.category !== categoryFilter) return false
      if (q && !it.name.toLowerCase().includes(q) && !it.category.toLowerCase().includes(q)) return false
      return true
    })
  }, [data, filter, categoryFilter, query])

  const branches = data?.branches ?? []
  const sum = data?.summary ?? { total: 0, available: 0, low_stock: 0, unavailable: 0 }

  return (
    <GelatoShell
      active="/owner/stock"
      title="Stock & Flavours"
      subtitle="Monitor flavour availability and manage branch inventory."
      actions={
        <label className="row" style={{ gap: 8, maxWidth: '100%', flexWrap: 'wrap' }}>
          <span className="g-mute" style={{ fontSize: 12.5, fontWeight: 700 }}>Branch:</span>
          <select
            aria-label="Select store branch"
            style={{ width: 'auto', minWidth: 0, maxWidth: '100%' }}
            value={branchId}
            onChange={(e) => selectBranch(e.target.value)}
          >
            {branches.map((b) => (
              <option key={b.id} value={String(b.id)}>
                {b.name} ({b.code})
              </option>
            ))}
          </select>
        </label>
      }
    >
      {loadErr && (
        <div className="g-cash-warning" role="alert">
          Unable to load stock inventory ({loadErr}).
        </div>
      )}

      {/* FOUR COMPACT STOCK OVERVIEW CARDS */}
      <div className="g-owner-stock-kpis">
        <section className="g-owner-stock-kpi" aria-label="Total Flavours">
          <div className="g-owner-stock-kpi-top">
            <span className="g-pill lavender">Total Flavours</span>
            <span className="g-revenue-amount g-num" style={{ fontSize: 24 }}>{sum.total}</span>
          </div>
          <span className="g-mute" style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {data ? `${data.selected.name} (${data.selected.code})` : 'Loading…'}
          </span>
        </section>

        <section className="g-owner-stock-kpi" aria-label="Available Flavours">
          <div className="g-owner-stock-kpi-top">
            <span className="g-pill pistachio">Available</span>
            <span className="g-revenue-amount g-num" style={{ fontSize: 24 }}>{sum.available}</span>
          </div>
          <span className="g-mute" style={{ fontSize: 12 }}>Ready to scoop</span>
        </section>

        <section className="g-owner-stock-kpi" aria-label="Low Stock Flavours">
          <div className="g-owner-stock-kpi-top">
            <span className="g-pill peach">Low Stock</span>
            <span className="g-revenue-amount g-num" style={{ fontSize: 24 }}>{sum.low_stock}</span>
          </div>
          <span className="g-mute" style={{ fontSize: 12 }}>At or below minimum</span>
        </section>

        <section className="g-owner-stock-kpi" aria-label="Unavailable Flavours">
          <div className="g-owner-stock-kpi-top">
            <span className="g-pill danger">Unavailable</span>
            <span className="g-revenue-amount g-num" style={{ fontSize: 24 }}>{sum.unavailable}</span>
          </div>
          <span className="g-mute" style={{ fontSize: 12 }}>Out of stock or marked off</span>
        </section>
      </div>

      {/* FLAVOUR INVENTORY SECTION */}
      <section className="g-card g-owner-stock-panel" aria-label="Flavour Inventory">
        <div className="row between" style={{ gap: 10, flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, fontSize: 18 }}>Flavour Inventory</h3>
            <span className="g-mute" style={{ fontSize: 12.5 }}>
              Synced live with Staff Scoops
            </span>
          </div>

          <div className="row" style={{ gap: 8, flexWrap: 'wrap', maxWidth: '100%' }}>
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              style={{ width: 'auto', minWidth: 0, maxWidth: '100%', padding: '7px 10px', fontSize: 13 }}
            >
              <option value="all">All Categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>

            <input
              aria-label="Search flavours by name"
              placeholder="Search flavours by name…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ width: 210, maxWidth: '100%', flex: '1 1 160px', padding: '7px 11px', fontSize: 13 }}
            />
          </div>
        </div>

        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} role="tablist" aria-label="Stock status filter">
          {(
            [
              ['all', `All Flavours (${sum.total})`],
              ['available', `Available (${sum.available})`],
              ['low_stock', `Low Stock (${sum.low_stock})`],
              ['unavailable', `Unavailable (${sum.unavailable})`],
            ] as [FilterKind, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={filter === k}
              className={`g-pill ${filter === k ? 'pink' : ''}`}
              style={{
                cursor: 'pointer',
                padding: '5px 12px',
                fontSize: 12,
                border: filter === k ? '1px solid var(--g-pink-deep)' : '1px solid var(--g-border)',
              }}
              onClick={() => setFilter(k)}
            >
              {label}
            </button>
          ))}
        </div>

        {!data && !loadErr ? (
          <p className="g-mute">Loading flavour inventory…</p>
        ) : !filtered.length ? (
          <div
            className="g-mute"
            style={{
              padding: '24px 16px',
              borderRadius: 16,
              background: 'var(--g-cream)',
              border: '1px dashed var(--g-border)',
              textAlign: 'center',
            }}
          >
            No matching flavours found for this filter.
          </div>
        ) : (
          <div className="g-owner-stock-grid">
            {filtered.map((item) => {
              const st = STATUS_META[item.status]
              const tint = flavourTint({ id: item.id })
              const qtyVal = draftQty[item.id] ?? String(item.quantity)
              const minVal = draftMin[item.id] ?? String(item.min_threshold)
              const parsedQty = /^\d+$/.test(qtyVal.trim()) ? Number(qtyVal.trim()) : null
              const parsedMin = /^\d+$/.test(minVal.trim()) ? Number(minVal.trim()) : null
              const isUnavailable = item.status === 'unavailable'
              const isExpanded = !!expanded[item.id]

              return (
                <article
                  key={item.id}
                  aria-label={item.name}
                  className={`g-owner-stock-card${isUnavailable ? ' is-unavailable' : item.status === 'low_stock' ? ' is-low' : ''}`}
                  style={{
                    ['--fl-bg' as string]: tint.bg,
                    ['--fl-accent' as string]: tint.accent,
                  }}
                >
                  <div className="g-owner-stock-photo-wrap">
                    <StockThumb item={item} />
                    {isUnavailable && <span className="g-soldout-badge">Sold out</span>}
                  </div>

                  <div className="g-owner-stock-meta">
                    <span className="g-owner-stock-name">{item.name}</span>
                    <span className="g-owner-stock-price">{rupees(item.price)}</span>
                  </div>

                  <div className="g-owner-stock-info">
                    <span className="g-owner-stock-qty" title={`${item.category} · Stock: ${item.quantity} ${item.unit} (min ${item.min_threshold})`}>
                      <strong className="g-num" style={{ color: 'var(--g-cocoa-deep)' }}>{item.quantity} {item.unit}</strong>{' '}
                      <span className="g-num">· min {item.min_threshold}</span>
                    </span>
                    <span className={`g-pill g-owner-stock-status ${st.cls}`}>{st.label}</span>
                  </div>

                  <div className="g-owner-stock-actions">
                    <button
                      type="button"
                      className={`g-btn sm${isExpanded ? ' primary' : ''}`}
                      aria-expanded={isExpanded}
                      onClick={() => setExpanded((cur) => ({ ...cur, [item.id]: !cur[item.id] }))}
                    >
                      {isExpanded ? 'Done' : 'Manage'}
                    </button>

                    {isUnavailable ? (
                      <button
                        type="button"
                        className="g-btn pistachio sm"
                        disabled={busy || item.quantity <= 0}
                        title={item.quantity <= 0 ? 'Increase stock above 0 first' : 'Mark flavour available for sale'}
                        onClick={() => updateStock(item, { manual_unavailable: false }, `${item.name} marked available`)}
                      >
                        Mark as Available
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="g-btn sm"
                        style={{ color: '#9F2A36' }}
                        disabled={busy}
                        onClick={() => updateStock(item, { manual_unavailable: true }, `${item.name} marked unavailable`)}
                      >
                        Mark as Unavailable
                      </button>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="g-owner-stock-editor">
                      <label className="g-owner-stock-edit-row">
                        <span className="g-mute" style={{ fontSize: 11.5, fontWeight: 700 }}>Stock ({item.unit})</span>
                        <div className="g-owner-stock-edit-controls">
                          <input
                            aria-label={`Stock quantity for ${item.name}`}
                            inputMode="numeric"
                            style={{ width: 58, textAlign: 'center', padding: '4px 6px', fontSize: 12.5 }}
                            value={qtyVal}
                            onChange={(e) => setDraftQty((cur) => ({ ...cur, [item.id]: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
                          />
                          <button
                            type="button"
                            className="g-btn sm"
                            disabled={busy || parsedQty === null || parsedQty === item.quantity}
                            onClick={() => parsedQty !== null && updateStock(item, { quantity: parsedQty }, `${item.name} stock updated to ${parsedQty} ${item.unit}`)}
                          >
                            Update Stock
                          </button>
                        </div>
                      </label>

                      <label className="g-owner-stock-edit-row">
                        <span className="g-mute" style={{ fontSize: 11.5, fontWeight: 700 }}>Min threshold ({item.unit})</span>
                        <div className="g-owner-stock-edit-controls">
                          <input
                            aria-label={`Minimum threshold for ${item.name}`}
                            inputMode="numeric"
                            style={{ width: 58, textAlign: 'center', padding: '4px 6px', fontSize: 12.5 }}
                            value={minVal}
                            onChange={(e) => setDraftMin((cur) => ({ ...cur, [item.id]: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
                          />
                          <button
                            type="button"
                            className="g-btn sm"
                            disabled={busy || parsedMin === null || parsedMin === item.min_threshold}
                            onClick={() => parsedMin !== null && updateStock(item, { min_threshold: parsedMin }, `Threshold saved for ${item.name}`)}
                          >
                            Save
                          </button>
                        </div>
                      </label>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>
    </GelatoShell>
  )
}
