import { useEffect, useState } from 'react'
import { api, rupees, useLive } from './live'
import { Icon, ScoopArt } from './art'
import { useAction } from './ui'

type F = { image?: string | null; id: string; name: string; price: number; color: string; vegan: boolean; allergens: string[]; tags: string[]; note: string; aliases: string[]; active: boolean; signature: boolean; per100g: number }
type Item = { image?: string | null; name: string; price: number; kind?: string }
type Doc = { flavours: F[]; toppings: Record<string, Item>; containers: Record<string, Item>; allergens: string[]; tags: string[]; built_in: string[] }
type Al = { kind: string; id: string; name: string; allergens: string[]; verified: boolean; by: string | null; ts: number | null }
type W = { enabled: boolean; per100g: number; min_g: number; max_g: number; tare_g: number }

/** Shrinks the chosen photo in the browser (max 480 px, WebP or JPEG) so uploads stay small and carry no camera data. */
async function shrink(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, 480 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.85))
  return blob && blob.type === 'image/webp' ? blob : (await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85)))!
}

function Photo({ kind, id, src, color, onDone }: { kind: string; id: string; src?: string | null; color?: string; onDone: () => void }) {
  const { toast } = useLive(), { busy, run } = useAction(toast)
  const pick = (file?: File) => file && run(async () => {
    if (!file.type.startsWith('image/')) throw new Error('Choose a photo (JPEG, PNG or WebP)')
    const blob = await shrink(file)
    const r = await fetch(`/api/menu/image/${kind}/${id}`, { method: 'PUT', headers: { 'Content-Type': blob.type }, body: blob })
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || 'The picture could not be saved')
    onDone()
  }, 'Picture saved')
  return (
    <div className="photo">{src ? <img src={src} alt="" /> : kind === 'flavour' ? <ScoopArt color={color ?? '#ccc'} id={id} size={56} /> : <Icon id={id} size={40} />}
      <div><label className="btn sm" style={{ cursor: busy ? 'wait' : 'pointer' }}>{src ? 'Change picture' : 'Add picture'}<input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} /></label>
        {src && <button className="btn ghost sm danger" disabled={busy} onClick={() => run(async () => { await api(`/api/menu/image/${kind}/${id}`, undefined, 'DELETE'); onDone() }, 'Picture removed')}>Remove</button>}
        <p className="mute" style={{ margin: '4px 0 0', fontSize: 12 }}>{src ? 'Your picture shows on the menu.' : 'Without one, a drawn picture is used.'}</p></div></div>
  )
}

const blank = (): F => ({ id: '', name: '', price: 90, color: '#f2b33d', vegan: false, allergens: ['milk'], tags: [], note: '', aliases: [], active: true, signature: false, per100g: 0 })
const toggle = (a: string[], v: string) => (a.includes(v) ? a.filter((x) => x !== v) : [...a, v])

export default function MenuEditor() {
  const { toast } = useLive(), { busy, run } = useAction(toast)
  const [al, setAl] = useState<Al[]>([]), [doc, setDoc] = useState<Doc | null>(null), [w, setW] = useState<W | null>(null), [open, setOpen] = useState<string | null>(null), [dirty, setDirty] = useState(false), [error, setError] = useState(''), [loadErr, setLoadErr] = useState('')
  const loadAl = () => api<Al[]>('/api/menu/allergens').then(setAl).catch(() => {})
  const load = () => {
    setLoadErr('')
    loadAl()
    api<Doc>('/api/menu/editor').then((d) => { setDoc(d); setDirty(false) }).catch((e) => setLoadErr((e as Error).message))
    api('/api/settings').then((s) => setW(s.weight)).catch((e) => setLoadErr((e as Error).message))
  }
  useEffect(load, [])
  // a new photo must not throw away edits the owner has not saved yet, so only the picture addresses are refreshed
  const photos = () => api<Doc>('/api/menu/editor').then((d) => setDoc((cur) => cur && {
    ...cur, flavours: cur.flavours.map((f) => ({ ...f, image: d.flavours.find((x) => x.id === f.id)?.image ?? null })),
    toppings: Object.fromEntries(Object.entries(cur.toppings).map(([k, v]) => [k, { ...v, image: d.toppings[k]?.image ?? null }])),
    containers: Object.fromEntries(Object.entries(cur.containers).map(([k, v]) => [k, { ...v, image: d.containers[k]?.image ?? null }])) })).catch(() => {})
  if (loadErr) return <section className="card empty"><b>Could not load the menu</b><span>{loadErr}</span><button className="btn sm" style={{ marginTop: 8, justifySelf: 'center' }} onClick={load}>Try again</button></section>
  if (!doc || !w) return <section className="card empty">Loading menu…</section>
  const set = (fn: (d: Doc) => void) => { const d = structuredClone(doc); fn(d); setDoc(d); setDirty(true); setError('') }
  const upd = (i: number, p: Partial<F>) => set((d) => { Object.assign(d.flavours[i], p) })
  const save = () => run(async () => {
    try {
      const { allergens: _a, tags: _t, built_in: _b, ...body } = doc
      await api('/api/menu/editor', body, 'PUT'); await api('/api/settings', { weight: w }, 'PUT'); load()
    } catch (e) { setError((e as Error).message); throw e }
  }, 'Menu saved. The counter has the new menu.')
  const own = new Set(doc.built_in)
  const todo = al.filter((a) => !a.verified), unchecked = new Set(todo.filter((a) => a.kind === 'flavour').map((a) => a.id))
  const verify = (items: Al[]) => run(async () => { setAl(await api<Al[]>('/api/menu/allergens/verify', { items: items.map((a) => ({ kind: a.kind, id: a.id })) })) }, 'Marked as checked')

  return (
    <div className="stack">
      <section className="card"><div className="row between"><div><h3>Menu</h3><p className="sub" style={{ margin: 0 }}>Change a price, add a flavour or hide one. Nothing is deleted, so old bills keep their names.</p></div>
        <span className="row"><button className="btn" onClick={() => { set((d) => { d.flavours.push(blank()) }); setOpen('new') }}>+ Add flavour</button><button className="btn primary" disabled={!dirty || busy} onClick={save}>Save menu</button></span></div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className={`banner ${todo.length ? 'warn' : ''}`} style={{ borderRadius: 10, display: 'block', background: todo.length ? '#fff3d6' : '#e9f9f1', color: 'var(--ink)' }}>
          <div className="row between"><b>{todo.length ? `${todo.length} of ${al.length} items have no allergen sign-off` : `All ${al.length} items checked against labels`}</b>
            <span className="row"><button className="btn sm" onClick={() => window.open('/api/menu/allergen-sheet', '_blank', 'width=900,height=800')}>Print check-sheet</button>
              {todo.length > 0 && <button className="btn sm primary" disabled={busy} onClick={() => confirm(`I have read the supplier label and recipe for all ${todo.length} items and the allergens shown are right.`) && verify(todo)}>Mark all as checked</button>}</span></div>
          {todo.length > 0 && <details style={{ marginTop: 8 }}><summary>Show items to check</summary>
            {todo.map((a) => <div key={a.kind + a.id} className="row between" style={{ padding: '4px 0' }}><span>{a.name}: <b>{a.allergens.join(', ') || 'no allergens'}</b></span><button className="btn sm" disabled={busy} onClick={() => verify([a])}>Mark checked</button></div>)}</details>}
          <p className="mute" style={{ margin: '6px 0 0', fontSize: 13 }}>Print the sheet, read each supplier label, tick what matches, then sign off here. Changing an item’s allergens removes its sign-off.</p></div>
        <p className="banner warn" style={{ borderRadius: 10 }}>Allergen lists must match your recipes. Check each flavour with your supplier labels before opening so staff can keep allergic customers safe.</p>
        <div className="mlist">{doc.flavours.map((f, i) => {
          const key = f.id || `new${i}`, isOpen = open === (f.id || 'new')
          return <div key={key} className={`mrow${f.active ? '' : ' hidden'}`}>
            <div className="row" style={{ gap: 12 }}><ScoopArt color={f.color} id={f.id} src={f.image} size={34} /><b style={{ flex: 1 }}>{f.name || 'New flavour'} {!f.active && <span className="chip">Hidden</span>} {f.signature && <span className="chip info">Only here</span>} {f.id && unchecked.has(f.id) && <span className="chip warn">Allergens not checked</span>}</b>
              <span className="num">{rupees(f.price)}</span><button className="btn sm" onClick={() => setOpen(isOpen ? null : f.id || 'new')}>{isOpen ? 'Close' : 'Edit'}</button></div>
            {isOpen && <div className="mform">
              {f.id ? <div className="wide"><Photo kind="flavour" id={f.id} src={f.image} color={f.color} onDone={photos} /></div> : <p className="mute wide" style={{ margin: 0 }}>Save the menu first, then you can add a picture.</p>}
              <label className="field">Name<input value={f.name} maxLength={40} onChange={(e) => upd(i, { name: e.target.value })} /></label>
              <label className="field">Price per scoop (₹)<input inputMode="numeric" value={f.price} onChange={(e) => upd(i, { price: +e.target.value.replace(/\D/g, '') })} /></label>
              <label className="field">Price per 100 g (₹, 0 = shop rate)<input inputMode="numeric" value={f.per100g} onChange={(e) => upd(i, { per100g: +e.target.value.replace(/\D/g, '') })} /></label>
              <label className="field">Colour<input type="color" value={f.color} onChange={(e) => upd(i, { color: e.target.value })} /></label>
              <label className="field wide">One line for customers<input value={f.note} maxLength={60} onChange={(e) => upd(i, { note: e.target.value })} /></label>
              <label className="field wide">Other names customers say, separated by commas<input value={f.aliases.join(', ')} onChange={(e) => upd(i, { aliases: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
              <div className="wide"><b>Contains (shown to allergic customers)</b><div className="seg wrap" role="group">{doc.allergens.map((a) => <button key={a} className={f.allergens.includes(a) ? 'on' : ''} aria-pressed={f.allergens.includes(a)} onClick={() => upd(i, { allergens: toggle(f.allergens, a) })}>{a}</button>)}</div></div>
              <div className="wide"><b>Mood groups</b><div className="seg wrap" role="group">{doc.tags.map((t) => <button key={t} className={f.tags.includes(t) ? 'on' : ''} aria-pressed={f.tags.includes(t)} onClick={() => upd(i, { tags: toggle(f.tags, t) })}>{t}</button>)}</div></div>
              <label className="check"><input type="checkbox" checked={f.vegan} onChange={(e) => upd(i, { vegan: e.target.checked })} />Dairy-free and egg-free (vegan)</label>
              <label className="check"><input type="checkbox" checked={f.signature} onChange={(e) => upd(i, { signature: e.target.checked })} />Only at our shop (shows in “Only at Boomerang”)</label>
              <div className="wide row end">                <button className={`btn ${f.active ? 'danger' : ''}`} onClick={() => upd(i, { active: !f.active })}>{f.active ? 'Hide from menu' : 'Show on menu'}</button>
                {!f.id && <button className="btn ghost" onClick={() => { set((d) => { d.flavours.splice(i, 1) }); setOpen(null) }}>Discard</button>}</div>
              {f.id && own.has(f.id) && <p className="mute wide" style={{ margin: 0 }}>If you rename a built-in flavour, its Hindi and regional names are dropped until a translator adds them.</p>}
            </div>}
          </div>
        })}</div>
      </section>

      <section className="card"><h3>Toppings and essences</h3><p className="sub">Customers can add any of these to any cone or cup.</p>
        <div className="table-wrap"><table className="table menu-table"><tbody>{Object.entries(doc.toppings).map(([id, t]) => <tr key={id}><td><Photo kind="topping" id={id} src={t.image} onDone={photos} /></td>
          <td className="name-col"><input value={t.name} maxLength={30} onChange={(e) => set((d) => { d.toppings[id].name = e.target.value })} /></td><td>{t.kind === 'essence' ? <span className="chip info">Essence</span> : 'Topping'}</td>
          <td className="r price-col"><input style={{ width: 88 }} inputMode="numeric" value={t.price} onChange={(e) => set((d) => { d.toppings[id].price = +e.target.value.replace(/\D/g, '') })} /></td></tr>)}</tbody></table></div></section>

      <section className="card"><h3>Cups and cones</h3>
        <div className="table-wrap"><table className="table menu-table"><tbody>{Object.entries(doc.containers).map(([id, t]) => <tr key={id}><td><Photo kind="container" id={id} src={t.image} onDone={photos} /></td>
          <td className="name-col"><input value={t.name} maxLength={30} onChange={(e) => set((d) => { d.containers[id].name = e.target.value })} /></td>
          <td className="r price-col"><input style={{ width: 88 }} inputMode="numeric" value={t.price} onChange={(e) => set((d) => { d.containers[id].price = +e.target.value.replace(/\D/g, '') })} /></td></tr>)}</tbody></table></div></section>

      <section className="card"><h3>Selling by weight</h3><p className="sub">For tubs filled and weighed at the counter. The counter takes the tub’s own weight off the scale reading.</p>
        <label className="check"><input type="checkbox" checked={w.enabled} onChange={(e) => { setW({ ...w, enabled: e.target.checked }); setDirty(true) }} />Allow selling by weight</label>
        <div className="mform">{([['per100g', 'Rate per 100 g (₹)'], ['tare_g', 'Empty tub weight (g)'], ['min_g', 'Smallest sale (g)'], ['max_g', 'Largest sale (g)']] as const).map(([k, label]) =>
          <label key={k} className="field">{label}<input inputMode="numeric" value={w[k]} onChange={(e) => { setW({ ...w, [k]: +e.target.value.replace(/\D/g, '') }); setDirty(true) }} /></label>)}</div>
        <p className="mute">A tub with mixed flavours is charged at the dearest flavour’s rate. Type the scale reading at the counter; connecting a scale automatically needs a hardware check first.</p></section>
    </div>
  )
}
