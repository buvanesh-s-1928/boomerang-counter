import { Plus } from 'lucide-react'
import { useState, type CSSProperties } from 'react'
import { api, rupees, weigh, type Flavour, type Menu } from './api'
import { lookOf } from './film/looks'
import { Btn, Dialog, Field, Problem, Scoop, useAct } from './ui'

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
  const Row = (list: Flavour[]) => <div className="shelf">{list.map((f) => <button key={f.id} className="tile" style={{ '--set': lookOf(f).set } as CSSProperties} onClick={() => open(f)} data-out={f.sold_out || f.hidden || undefined}>
    <span className="pic"><Scoop f={f} /></span><span className="name">{f.name}{f.sold_out && !f.hidden ? <small>Sold out today</small> : f.per100g ? <small>{rupees(f.per100g)} for 100 g</small> : null}</span>
    {f.left != null && <span className="left" data-low={f.left < 600 || undefined} style={{ '--w': `${Math.min(100, f.left / 40)}%` } as CSSProperties}><i />{weigh(f.left)} left</span>}</button>)}</div>
  return (
    <main className="page">
      <header><div><h1>Flavours</h1><p>{rupees(menu.rate)} for 100 g, unless a flavour has its own price. Tap one to change it or count its tub.</p></div><Btn kind="primary" onClick={() => open(BLANK)}><Plus size={20} />Add a flavour</Btn></header>
      {Row(on)}
      {off.length > 0 && <><h2>Off the menu</h2>{Row(off)}</>}
      {edit && <Dialog title={edit.id ? edit.name || 'Edit flavour' : 'Add a flavour'} onClose={() => setEdit(null)}>
        <form onSubmit={save}>
          <Field label="Name"><input className="input" autoFocus={!edit.id} required minLength={2} maxLength={32} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <div className="two"><Field label="Price for 100 g"><input className="input" type="number" min={1} max={5000} placeholder={`Shop price, ₹${menu.rate}`} value={edit.per100g ?? ''} onChange={(e) => setEdit({ ...edit, per100g: e.target.value ? +e.target.value : null })} /></Field>
            <Field label="Colour"><input className="input" type="color" value={edit.color} onChange={(e) => setEdit({ ...edit, color: e.target.value.toUpperCase() })} /></Field></div>
          {edit.id && <><div className="two"><Field label="Left in the tub, in grams"><input className="input" type="number" min={0} max={50000} placeholder="Not counted" value={edit.left ?? ''} onChange={(e) => setEdit({ ...edit, left: e.target.value ? +e.target.value : null })} /></Field><Btn kind="outline" onClick={() => setEdit({ ...edit, left: 4000 })}>New 4 kg tub</Btn></div>
            <div><label className="check"><input className="switch" type="checkbox" checked={edit.sold_out} onChange={(e) => setEdit({ ...edit, sold_out: e.target.checked })} />Sold out today</label>
              <label className="check"><input className="switch" type="checkbox" checked={edit.hidden} onChange={(e) => setEdit({ ...edit, hidden: e.target.checked })} />Take it off the menu</label></div></>}
          <Problem>{error}</Problem>
          <Btn type="submit" kind="primary" size="l" disabled={busy}>{edit.id ? 'Save flavour' : 'Add flavour'}</Btn>
        </form>
      </Dialog>}
    </main>
  )
}
