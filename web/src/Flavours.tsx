import { useState } from 'react'
import { api, rupees, type Flavour, type Menu } from './api'
import { lookOf } from './film/looks'
import { Dialog, Problem, Scoop, useAct } from './ui'

const BLANK = { id: '', name: '', color: '#F59DB0', per100g: null, sold_out: false, hidden: false }

export default function Flavours({ menu }: { menu: Menu }) {
  const [edit, setEdit] = useState<Flavour | null>(null)
  const { busy, error, act, setError } = useAct()
  const open = (f: Flavour) => { setError(''); setEdit(f) }
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const { id, left, ...f } = edit!
    if (id && left != null && left !== menu.flavours.find((x) => x.id === id)?.left && !(await act(() => api(`stock/${id}`, { grams: left }, 'PUT')))) return
    if (await act(() => (id ? api(`menu/${id}`, f, 'PATCH') : api('menu', { name: f.name, color: f.color, per100g: f.per100g })))) setEdit(null)
  }
  const on = menu.flavours.filter((f) => !f.hidden), off = menu.flavours.filter((f) => f.hidden)
  const Row = (list: Flavour[]) => <div className="shelf">{list.map((f) => <button key={f.id} className="pan" style={{ '--set': lookOf(f).set } as React.CSSProperties} onClick={() => open(f)}><Scoop f={f} /><span>{f.name}{f.sold_out && !f.hidden ? <i>Sold out</i> : f.per100g ? <i>{rupees(f.per100g)}</i> : null}{f.left != null && <u data-low={f.left < 600 || undefined} style={{ '--left': `${Math.min(100, f.left / 40)}%` } as React.CSSProperties} />}</span></button>)}</div>
  return (
    <main className="page">
      <div className="row between"><div><h1>Flavours</h1><p className="hint">{rupees(menu.rate)} for 100 g, unless a flavour has its own price. A mixed tub is charged at its dearest flavour. The line under a flavour shows what is left of its tub.</p></div><button className="main" onClick={() => open(BLANK)}>Add a flavour</button></div>
      {Row(on)}
      {off.length > 0 && <><h2>Off the menu</h2>{Row(off)}</>}
      {edit && <Dialog title={edit.id ? 'Edit flavour' : 'Add a flavour'} onClose={() => setEdit(null)}>
        <form className="fields" onSubmit={save}>
          <label>Name<input autoFocus={!edit.id} required minLength={2} maxLength={32} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <label>Price for 100 g<input type="number" min={1} max={5000} placeholder={`Shop price, ₹${menu.rate}`} value={edit.per100g ?? ''} onChange={(e) => setEdit({ ...edit, per100g: e.target.value ? +e.target.value : null })} /></label>
          <label>Colour on the customer’s screen<input type="color" value={edit.color} onChange={(e) => setEdit({ ...edit, color: e.target.value.toUpperCase() })} /></label>
          {edit.id && <><label>Ice cream left, in grams<span className="row"><input type="number" min={0} max={50000} placeholder="Not counted" value={edit.left ?? ''} onChange={(e) => setEdit({ ...edit, left: e.target.value ? +e.target.value : null })} style={{ flex: 1, width: 0 }} /><button type="button" onClick={() => setEdit({ ...edit, left: 4000 })}>New 4 kg tub</button></span></label><label className="tick"><input type="checkbox" checked={edit.sold_out} onChange={(e) => setEdit({ ...edit, sold_out: e.target.checked })} />Sold out today</label>
            <label className="tick"><input type="checkbox" checked={edit.hidden} onChange={(e) => setEdit({ ...edit, hidden: e.target.checked })} />Take it off the menu</label></>}
          <Problem>{error}</Problem>
          <button className="main" disabled={busy}>{edit.id ? 'Save flavour' : 'Add flavour'}</button>
        </form>
      </Dialog>}
    </main>
  )
}
