import { useEffect, useMemo, useRef, useState } from 'react'
import { useAssistant } from './voice/assistant'
import { api, rupees, useLive, type Cart, type Flavour, type Public, type Voice } from './live'
import { registerUi, T } from './i18n'
import { Qr, upiLink } from './qr'
import { Logo } from './ui'
import { Icon, ScoopArt } from './art'
import { setSlow } from './voice/mouth'
import { getLang, LANG_NAMES, setLang, type Lang } from './voice/lang'

type Topping = { image?: string | null; name: string; name_hi: string; price: number; allergens: string[]; kind?: string }
type Cluster = { id: string; title: string; emoji: string; ids: string[] }
type Menu = { flavours: Flavour[]; containers: Record<string, { name: string; price: number; allergens: string[] }>; toppings: Record<string, Topping>; names_hi: Record<string, string>; popular: string[]; soldout: string[]; clusters: Cluster[]; weight: { enabled: boolean; per100g: number } }
type Placed = { id: number; total: number; token: number }
type Club = { visits: number; every: number; reward_due: boolean; reward: string }
const NUMPAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'Save']

function Orb({ phase, level, onTap }: { phase: string; level: number; onTap: () => void }) {
  const cls = phase === 'awake' ? 'awake' : phase === 'thinking' ? 'think' : phase === 'speaking' ? 'speak' : 'idle'
  const label = phase === 'awake' ? 'Listening…' : phase === 'thinking' ? 'Thinking…' : phase === 'speaking' ? 'Speaking…' : 'Tap to talk'
  return (
    <button className={`orb ${cls}`} style={{ ['--level' as string]: level }} onClick={onTap} aria-label={label}>
      <svg viewBox="-118 -118 236 236" aria-hidden>
        <defs><radialGradient id="orbg" cx=".35" cy=".3"><stop offset="0" stopColor="#ffe3a0" /><stop offset=".55" stopColor="#ffb020" /><stop offset="1" stopColor="#e23d78" /></radialGradient></defs>
        <circle className="halo" r="94" /><circle className="core" r="64" />
        <path className="arc" d="M-84 -14A86 86 0 0 1 36 -78" /><path className="arc" style={{ opacity: .5 }} d="M84 14A86 86 0 0 1 -36 78" />
      </svg>
      <span className="orb-label" aria-hidden>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" x2="12" y1="19" y2="22" /></svg>
        {label}
      </span>
    </button>
  )
}

const CONFETTI = Array.from({ length: 28 }, (_, i) => i)

function Receipt({ order, info, lang, onDone }: { order: Placed; info: Public | null; lang: Lang; onDone: () => void }) {
  const t = T(lang)
  const [num, setNum] = useState(''), [club, setClub] = useState<Club | null>(null), [err, setErr] = useState('')
  const press = async (k: string) => {
    if (k === '⌫') return setNum((n) => n.slice(0, -1))
    if (k !== 'Save') return setNum((n) => (n + k).slice(0, 10))
    try { setClub(await api<Club>(`/api/kiosk/orders/${order.id}/phone`, { phone: num })) } catch (e) { setErr((e as Error).message) }
  }
  useEffect(() => { const x = setTimeout(onDone, 60000); return () => clearTimeout(x) }, [])
  const pay = info?.payment
  return (
    <div className="token">
      <div className="confetti" aria-hidden>{CONFETTI.map((i) => <i key={i} style={{ ['--x' as string]: `${(i * 37) % 100}%`, ['--d' as string]: `${(i % 7) * 0.12}s`, ['--c' as string]: ['#0b8a74', '#e23d78', '#ffb020', '#22b07d'][i % 4] }} />)}</div>
      <p className="mute">{t.token}</p><div className="n">{order.token}</div>
      <h2 style={{ color: 'var(--ink)' }}>{rupees(order.total)} · {t.payCounter}</h2>
      <p className="mute">{t.callOut}</p>
      {pay?.upi_id && <div className="payqr"><Qr value={upiLink(pay, order.total, `Order ${order.token}`)} size={170} label={t.scan} /><div><b>{t.scan}</b><p className="mute" style={{ margin: '4px 0 0', fontSize: 14 }}>{t.scanSub}</p></div></div>}
      {club ? <div className="club">
        <p className="ok-text">{info?.whatsapp_bills ? t.savedWa : t.savedCounter}</p>
        <div className="stamps" aria-label={t.visit(club.visits)}>{Array.from({ length: club.every }, (_, i) => <i key={i} className={i < club.visits % club.every || (club.visits % club.every === 0 && club.visits > 0) ? 'on' : ''} />)}</div>
        <p><b>{t.visit(club.visits)}</b>{club.reward_due ? <><br />{t.reward} <b>{club.reward}</b></> : <><br /><span className="mute">{t.toGo(club.every - (club.visits % club.every))}</span></>}</p>
      </div> : <>
        <p style={{ fontWeight: 600 }}>{t.wantBill} <span className="mute">{t.optional}</span></p>
        <div style={{ font: '600 26px var(--display)', letterSpacing: 2, minHeight: 34 }}>{num || t.mobile}</div>
        <div className="keys">{NUMPAD.map((k) => <button key={k} onClick={() => press(k)} disabled={k === 'Save' && num.length < 10} style={k === 'Save' ? { background: 'var(--blue)', color: '#fff', borderColor: 'var(--blue)' } : undefined}>{k === 'Save' ? t.save : k}</button>)}</div>
        {err && <p className="error">{err}</p>}</>}
      <button className="btn big" onClick={onDone}>{t.done}</button>
    </div>
  )
}

function TubPanel({ menu, avoid, onPlaced, onClose }: { menu: Menu; avoid: Set<string>; onPlaced: (o: Placed) => void; onClose: () => void }) {
  const [pick, setPick] = useState<string[]>([]), [size, setSize] = useState<250 | 500 | 1000>(500), [err, setErr] = useState('')
  const ok = menu.flavours.filter((f) => !menu.soldout.includes(f.id) && !f.allergens.some((a) => avoid.has(a)))
  const rate = Math.max(menu.weight.per100g, ...pick.map((id) => menu.flavours.find((f) => f.id === id)?.per100g ?? 0))
  const go = async () => { try { onPlaced(await api<Placed>('/api/kiosk/tub', { flavours: pick, size_g: size })) } catch (e) { setErr((e as Error).message) } }
  return (
    <div className="cart" style={{ display: 'grid', gap: 10 }}>
      <div className="row between"><h3 style={{ margin: 0 }}>🍨 Fill a tub, pay by weight</h3><button className="btn ghost sm" onClick={onClose}>Close</button></div>
      <p className="mute" style={{ margin: 0, fontSize: 14 }}>Pick up to four flavours. We fill the tub and weigh it at the counter, so the final price depends on the real weight.</p>
      <div className="seg wrap" role="group" aria-label="Flavours">{ok.map((f) => <button key={f.id} className={pick.includes(f.id) ? 'on' : ''} aria-pressed={pick.includes(f.id)} onClick={() => setPick((p) => p.includes(f.id) ? p.filter((x) => x !== f.id) : p.length < 4 ? [...p, f.id] : p)}>{f.name}</button>)}</div>
      <div className="seg" role="group" aria-label="Size">{([250, 500, 1000] as const).map((g) => <button key={g} className={size === g ? 'on' : ''} onClick={() => setSize(g)}>{g === 1000 ? '1 kg' : `${g} g`}</button>)}</div>
      {pick.length > 0 && <p style={{ margin: 0 }}>About <b className="num">{rupees(Math.round(rate * size / 100))}</b> for {size === 1000 ? '1 kg' : `${size} g`}. The counter confirms the exact price.</p>}
      {err && <p className="error">{err}</p>}
      <button className="btn primary big" disabled={!pick.length} onClick={go}>Place my tub order</button>
    </div>
  )
}

function Line({ i, n, menu, lang, avoid, edit, onEdit, run }: { i: Cart['items'][number]; n: number; menu: Menu; lang: Lang; avoid: Set<string>; edit: boolean; onEdit: () => void; run: (op: string, value?: string) => void }) {
  const t = T(lang), scoops = i.flavours.length
  return (
    <div className="cline">
      <div className="line"><span>{i.label}</span><b className="num">{rupees(i.price)}</b></div>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn ghost sm" onClick={onEdit}>{edit ? t.close : t.edit}</button>
        <button className="btn ghost sm" onClick={() => run('duplicate')}>+ {t.another}</button>
        <button className="btn ghost sm danger" onClick={() => run('remove')}>{t.remove}</button>
      </div>
      {edit && <div className="editor">
        <div className="seg wrap" role="group" aria-label={t.scoops}>{[1, 2, 3].map((k) => <button key={k} className={scoops === k ? 'on' : ''} onClick={() => run('scoops', String(k))}>{k === 1 && lang === 'en' ? '1 Scoop' : `${k} ${t.scoops}`}</button>)}</div>
        <div className="seg wrap" role="group">{Object.keys(menu.containers).map((c) => {
          const bad = menu.containers[c].allergens.some((a) => avoid.has(a))
          return <button key={c} className={i.container === c ? 'on' : ''} disabled={bad} onClick={() => run('container', c)}>{(t as Record<string, unknown>)[c] as string ?? menu.containers[c].name}{menu.containers[c].price ? ` +₹${menu.containers[c].price}` : ''}</button>
        })}</div>
        <div className="seg wrap" role="group" aria-label={t.toppings}>{Object.entries(menu.toppings).map(([id, tp]) => {
          const bad = tp.allergens.some((a) => avoid.has(a))
          return <button key={id} className={i.toppings.includes(id) ? 'on' : ''} disabled={bad} onClick={() => run('topping', id)}>{tp.image ? <img src={tp.image} alt="" width={20} height={20} style={{ borderRadius: 6, objectFit: 'cover' }} /> : <Icon id={id} kind={tp.kind} size={16} />} {lang === 'hi' ? tp.name_hi : tp.name} +₹{tp.price}</button>
        })}</div>
      </div>}
    </div>
  )
}

export default function Kiosk() {
  const { pub } = useLive()
  const [menu, setMenu] = useState<Menu | null>(null)
  const [cart, setCart] = useState<Cart>({ items: [], total: 0, avoid: [] })
  const [placed, setPlaced] = useState<Placed | null>(null)
  const [info, setInfo] = useState<Public | null>(pub)
  const [picked, setPicked] = useState<string[]>([])
  const [touchOnly, setTouchOnly] = useState(false)
  const [lang, setLangState] = useState<Lang>(getLang())
  const [editing, setEditing] = useState<number | null>(null), [note, setNote] = useState(''), [menuErr, setMenuErr] = useState('')
  const last = useRef(Date.now())
  const t = T(lang)

  const loadMenu = () => api<Menu>('/api/menu').then((m) => { setMenu(m); setMenuErr('') }).catch((e) => setMenuErr((e as Error).message))
  useEffect(() => {
    loadMenu()
    api<Public>('/api/public').then((p) => { registerUi(p.ui); setInfo(p); if (!p.languages.includes(getLang())) { setLang(p.default_lang); setLangState(p.default_lang) } }).catch(() => {})
  }, [])
  useEffect(() => { const x = setInterval(loadMenu, 30000); return () => clearInterval(x) }, [])
  const voice = info?.voice

  const respond = async (text: string) => {
    last.current = Date.now()
    const r = await api<Voice>('/api/kiosk/message', { text, lang: getLang() })
    if (r.lang && r.lang !== getLang()) { setLang(r.lang); setLangState(r.lang) }   // the customer switched language by speaking
    setCart(r.cart); setPicked(r.cards); setNote('')
    if (r.order) setPlaced(r.order)
    return { reply: r.reply, done: !!r.order }
  }
  const a = useAssistant({ handsFree: voice?.hands_free ?? true, greeting: async () => (await api<{ text: string }>(`/api/kiosk/greeting?lang=${getLang()}`)).text, respond })

  const reset = async () => { await api('/api/kiosk/reset', {}).catch(() => {}); setCart({ items: [], total: 0, avoid: [] }); setPlaced(null); setPicked([]); setEditing(null); a.sleep() }
  useEffect(() => {   // A walked-away customer's cart and allergy notes must not greet the next person.
    const x = setInterval(() => { if (!placed && (cart.items.length || cart.avoid.length) && Date.now() - last.current > 120000) reset() }, 5000)
    return () => clearInterval(x)
  }, [placed, cart])

  const pickLang = (l: Lang) => { if (l === lang) return; setLang(l); setLangState(l); a.ask(({ en: 'english', hi: 'हिंदी', ta: 'தமிழ்', te: 'తెలుగు', kn: 'ಕನ್ನಡ', ml: 'മലയാളം' } as const)[l]) }
  const edit = async (op: string, index = 0, value = '') => {
    last.current = Date.now()
    try { const r = await api<Voice>('/api/kiosk/cart', { op, index, value }); setCart(r.cart); setNote(r.reply) } catch (e) { setNote((e as Error).message) }
  }

  const [tub, setTub] = useState(false), [easy, setEasy] = useState(() => localStorage.getItem('easy') === '1'), [cluster, setCluster] = useState('all'), [helped, setHelped] = useState(false)
  useEffect(() => { setSlow(easy); localStorage.setItem('easy', easy ? '1' : '0') }, [easy])
  const callStaff = async () => { await api('/api/kiosk/help', {}).catch(() => {}); setHelped(true); setTimeout(() => setHelped(false), 8000) }
  const step = placed ? 3 : cart.items.length ? 2 : 1
  const status = a.phase === 'idle' ? '' : a.phase === 'sleeping' ? (voice?.hands_free ? t.sayHey : t.tapTalk) : a.phase === 'awake' ? t.hearing : a.phase === 'thinking' ? t.thinking : ''
  const avoid = useMemo(() => new Set(cart.avoid), [cart.avoid])
  const popular = new Set(menu?.popular ?? []), out = new Set(menu?.soldout ?? [])
  const brand = info?.brand ?? 'Boomerang Ice Creams'
  const langs = info?.languages ?? ['en']

  return (
    <main className={`kiosk${easy ? ' easy' : ''}`}>
      {a.phase === 'idle' && !touchOnly && (
        <div className="mic-start" role="dialog" aria-label="Start">
          <Logo id="lk" /><h2>{brand}</h2>
          {langs.length > 1 && <div className="seg big wrap" role="group" aria-label="Language">{langs.map((l) => <button key={l} className={l === lang ? 'on' : ''} onClick={() => { setLang(l); setLangState(l) }}>{LANG_NAMES[l]}</button>)}</div>}
          <p style={{ opacity: .8, maxWidth: 420 }}>{t.tapSub}</p>
          <button className="btn primary big" onClick={() => a.start()}>{t.start}</button>
          {a.error && <p className="error" style={{ color: '#ffb3b8' }}>{a.error}</p>}
          <button className="btn ghost" style={{ color: '#fff' }} onClick={() => setTouchOnly(true)}>{(t as { touchOnly?: string }).touchOnly ?? 'Use touch instead'}</button>
        </div>
      )}
      <section className="stage">
        <div className="head"><span className="brand"><Logo id="lk2" />{brand}</span>
          <span className="row" style={{ gap: 10 }}>
            {langs.length > 1 && <span className="seg dark wrap" role="group" aria-label="Language">{langs.map((l) => <button key={l} className={l === lang ? 'on' : ''} onClick={() => pickLang(l)}>{LANG_NAMES[l]}</button>)}</span>}
            <button className="chip help" onClick={() => setEasy(!easy)} aria-pressed={easy}>Aa {easy ? t.normalText : t.bigText}</button>
            <button className="chip help alert" onClick={callStaff}>🙋 {helped ? t.helpSent : t.helpBtn}</button>
            <span className="chip" style={{ background: 'rgba(255,255,255,.12)', color: '#fff' }}>{a.phase === 'idle' ? t.micOff : t.listening}</span></span></div>
        <div style={{ display: 'grid', gap: 18, justifyItems: 'center', alignContent: 'center' }}>
          <Orb phase={a.phase} level={a.level} onTap={() => a.talk()} />
          <div className="heard" aria-live="polite">{a.heard && a.phase !== 'sleeping' ? `“${a.heard}”` : status}</div>
          <p className="say" aria-live="polite">{a.said || (info?.tagline ?? '')}</p>
          {a.error && <p style={{ color: '#ffb3b8', fontWeight: 600 }}>{a.error}</p>}
        </div>
        <div className="hint">{!placed && t.try.map((x) => <button key={x} onClick={() => a.ask(x)}>{x}</button>)}</div>
      </section>
      <aside className="side">
        {placed ? <Receipt order={placed} info={info} lang={lang} onDone={reset} /> : <>
          <div className="steps" aria-label={t.step(step)}>{[1, 2, 3].map((n) => <i key={n} className={n <= step ? 'on' : ''} />)}</div>
          <div className="row between"><h3>{cart.items.length ? t.yourOrder : t.flavours}</h3>
            <span className="row" style={{ gap: 6 }}>{cart.can_undo && <button className="btn ghost sm" onClick={() => edit('undo')}>↶ {t.undo}</button>}{cart.avoid.length > 0 && <span className="chip warn">{t.avoiding} {cart.avoid.join(', ')}</span>}</span></div>
          {cart.items.length > 0 && menu && <div className="cart">
            {cart.items.map((i, n) => <Line key={n} i={i} n={n} menu={menu} lang={lang} avoid={avoid} edit={editing === n} onEdit={() => setEditing(editing === n ? null : n)} run={(op, v) => edit(op, n, v)} />)}
            <div className="total"><span>{t.total}</span><span className="num">{rupees(cart.total)}</span></div>
            {note && <p className="mute" style={{ margin: '8px 0 0', fontSize: 14 }} aria-live="polite">{note}</p>}
            <button className="btn primary big" style={{ width: '100%', marginTop: 10 }} onClick={() => a.ask(lang === 'hi' ? 'कन्फर्म' : 'confirm')}>{t.place}</button>
            {cart.total > 0 && !cart.items.some((i) => i.container === 'waffle') && <p className="mute" style={{ marginTop: 8, fontSize: 14 }}>{t.tip}</p>}
          </div>}
          {menuErr && !menu && <div className="empty"><b>Could not load the menu</b><span>{menuErr}</span><button className="btn sm" style={{ marginTop: 8, justifySelf: 'center' }} onClick={loadMenu}>Try again</button></div>}
          {menu?.weight?.enabled && !tub && <button className="btn" style={{ width: '100%' }} onClick={() => setTub(true)}>🍨 Fill a tub, pay by weight</button>}
          {tub && menu && <TubPanel menu={menu} avoid={avoid} onClose={() => setTub(false)} onPlaced={(o) => { setTub(false); setPlaced(o) }} />}
          {menu && <div className="moods" role="group" aria-label={t.moods}>
            {[{ id: 'all', title: t.allMenu, emoji: '🍨', ids: [] as string[] }, ...menu.clusters].map((c) => <button key={c.id} aria-pressed={cluster === c.id} className={cluster === c.id ? 'on' : ''} onClick={() => setCluster(c.id)}><span aria-hidden>{c.emoji}</span> {c.title}</button>)}</div>}
          <div className="menu">{menu?.flavours.filter((f) => cluster === 'all' || menu.clusters.find((c) => c.id === cluster)?.ids.includes(f.id)).map((f, n) => {
            const clash = f.allergens.some((x) => avoid.has(x)), gone = out.has(f.id)
            return <button key={f.id} className={`scoop${picked.includes(f.id) ? ' pick' : ''}${clash || gone ? ' off' : ''}`} style={{ ['--c' as string]: f.color }} disabled={clash || gone} onClick={() => a.ask(f.name)}>
              {gone ? <span className="pop gone">{t.soldout}</span> : popular.has(f.id) ? <span className="pop">{t.popular}</span> : f.signature && <span className="pop sig">✨</span>}
              <span className="art"><ScoopArt color={f.color} id={f.id} src={f.image} size={easy ? 72 : 54} mood={n % 3 === 0 ? 'smile' : n % 3 === 1 ? 'wow' : 'wink'} /></span><b>{lang === 'hi' ? menu.names_hi[f.id] ?? f.name : f.name}</b><small>{rupees(f.price)} · {f.note}</small></button>
          })}</div>
        </>}
      </aside>
    </main>
  )
}
