import { useEffect, useState, type ReactNode } from 'react'
import { api, useLive } from './live'
import HqLink from './HqLink'
import { Field, useAction } from './ui'

type Cfg = Record<string, any>
const CHANNELS = [['whatsapp', 'WhatsApp'], ['telegram', 'Telegram'], ['email', 'Email']] as const
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

export function Section({ id, title, sub, children }: { id: string; title: string; sub?: string; children: ReactNode }) {
  return <section className="card" id={id} style={{ scrollMarginTop: 80 }}><h3>{title}</h3>{sub && <p className="sub">{sub}</p>}{children}</section>
}

export default function Settings({ onChange }: { onChange: () => void }) {
  const { toast, state, refresh } = useLive(), { busy, run } = useAction(toast)
  const [cfg, setCfg] = useState<Cfg | null>(null), [orig, setOrig] = useState('')
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [meta, setMeta] = useState<{ set: Record<string, boolean>; ready: Record<string, boolean> }>({ set: {}, ready: {} }), [loadErr, setLoadErr] = useState('')
  const load = (d: Cfg) => {
    const { secrets_set, owner_channels, voices: _v, outbox, ...c } = d
    setCfg(c); setOrig(JSON.stringify(c)); setMeta({ set: secrets_set, ready: owner_channels }); setSecrets({}); setLoadErr('')
  }
  useEffect(() => { api('/api/settings').then(load).catch((e) => setLoadErr((e as Error).message)) }, [])
  if (loadErr) return <div className="card empty"><b>Could not load settings</b><span>{loadErr}</span></div>
  if (!cfg) return <div className="card empty">Loading settings…</div>

  const set = (path: string, v: unknown) => setCfg((c) => { const n = structuredClone(c!); const k = path.split('.'); let o = n; k.slice(0, -1).forEach((x) => (o = o[x])); o[k.at(-1)!] = v; return n })
  const T = (path: string, label: string, o: { hint?: string; type?: string; wide?: boolean; ph?: string } = {}) => {
    const v = path.split('.').reduce((a: any, k) => a[k], cfg)
    return <Field label={label} hint={o.hint} wide={o.wide}><input type={o.type ?? 'text'} value={v ?? ''} placeholder={o.ph} onChange={(e) => set(path, o.type === 'number' ? +e.target.value : e.target.value)} /></Field>
  }
  const C = (path: string, label: string, wide = false) => <label className={`check${wide ? ' wide' : ''}`}><input type="checkbox" checked={!!path.split('.').reduce((a: any, k) => a[k], cfg)} onChange={(e) => set(path, e.target.checked)} />{label}</label>
  const sec = (key: string, label: string, ph = '') => <Field label={label} hint={meta.set[key] ? 'Saved. Type a new value to replace it.' : undefined}><input type="password" autoComplete="new-password" placeholder={meta.set[key] ? '••••••••••' : ph} value={secrets[key] ?? ''} onChange={(e) => setSecrets({ ...secrets, [key]: e.target.value })} /></Field>
  const list = (path: string, key: string) => {
    const group: string[] = cfg[path][key]
    return <div className="row" style={{ gap: 16 }}>{CHANNELS.map(([c, n]) => <label key={c} className="check"><input type="checkbox" checked={group.includes(c)} onChange={(e) => set(`${path}.${key}`, e.target.checked ? [...group, c] : group.filter((x) => x !== c))} />{n}</label>)}</div>
  }
  const dirty = JSON.stringify(cfg) !== orig || Object.values(secrets).some(Boolean)
  const save = () => run(async () => { load(await api('/api/settings', { ...cfg, secrets }, 'PUT')); onChange(); refresh() }, 'Settings saved')
  const test = (channel: string) => run(async () => {
    if (dirty) await api('/api/settings', { ...cfg, secrets }, 'PUT').then(load)
    const r = await api('/api/settings/test', { channel })
    toast(r.status === 'sent' ? 'Test message sent. Check your phone.' : `Could not send: ${r.error ?? 'it will retry'}`, r.status !== 'sent')
  })
  const edit = (kind: 'opening' | 'closing') => <Field label={kind === 'opening' ? 'Opening routine' : 'Closing routine'} hint="One task per line" wide>
    <textarea rows={6} value={cfg.checklists[kind].join('\n')} onChange={(e) => set(`checklists.${kind}`, e.target.value.split('\n'))} /></Field>

  return (
    <div className="settings">
      <aside>{[['shop', 'Shop and GST'], ['payment', 'UPI and rewards'], ['hours', 'Hours and routines'], ['owner', 'You and your alerts'], ['channels', 'WhatsApp, Telegram, email'], ['reports', 'Reports'], ['voice', 'Counter mic'], ['camera', 'Camera']].map(([id, t]) => <a key={id} href={`#${id}`}>{t}</a>)}</aside>
      <div className="stack">
        <Section id="shop" title="Shop and GST" sub="These print on every bill.">
          <div className="form">{T('brand.name', 'Shop name')}{T('brand.invoice_prefix', 'Bill number prefix', { hint: 'Bills read BM/26-27/00001' })}
            {T('brand.address', 'Address', { wide: true })}{T('brand.phone', 'Shop phone')}{T('brand.tagline', 'Shop tagline')}
            {T('brand.gstin', 'GSTIN', { hint: '15 characters. Leave empty if not registered.' })}{T('brand.fssai', 'FSSAI licence number')}
            {T('tax.rate', 'GST rate (%)', { type: 'number', hint: 'Ice cream is taxed differently if sold from a parlour or a restaurant. Confirm with your CA.' })}
            <Field label="Prices on the menu"><select value={cfg.tax.inclusive ? 'in' : 'ex'} onChange={(e) => set('tax.inclusive', e.target.value === 'in')}><option value="in">Include GST (MRP style)</option><option value="ex">Exclude GST (added at billing)</option></select></Field>
            {C('tax.confirmed', 'My CA has confirmed this GST rate', true)}{T('receipt.footer', 'Footer line on the bill', { wide: true })}{C('receipt.send_whatsapp', 'Send bills on WhatsApp when the customer gives a number', true)}</div>
        </Section>
        <Section id="hours" title="Hours and routines" sub="Staff tick these off at the counter. You are told if a routine is late.">
          <div className="form">{T('hours.open', 'Opening time', { type: 'time' })}{T('hours.close', 'Closing time', { type: 'time' })}{edit('opening')}{edit('closing')}</div>
        </Section>
        <Section id="owner" title="You and your alerts" sub="Where we reach you, and what is worth a message right away.">
          <div className="form">{T('owner.name', 'Your name')}{T('owner.whatsapp', 'Your WhatsApp number', { ph: '98765 43210' })}{T('owner.telegram_chat', 'Your Telegram chat ID')}{T('owner.email', 'Your email')}
            {C('alerts.instant', 'Message me the moment something goes wrong', true)}
            <Field label="Which alerts"><select value={cfg.alerts.min_severity} onChange={(e) => set('alerts.min_severity', e.target.value)}><option value="warning">Everything (warnings and critical)</option><option value="critical">Only critical problems</option></select></Field>
            {T('alerts.cooldown_s', 'Don’t repeat the same alert for (seconds)', { type: 'number' })}
            <Field label="Send alerts to" wide>{list('alerts', 'channels')}</Field></div>
        </Section>
        <Section id="channels" title="WhatsApp, Telegram and email" sub="Connect at least one. Secrets stay on this computer and are never shown again.">
          <div className="stack"><div className="card" style={{ background: 'var(--bg)', boxShadow: 'none' }}><div className="row between"><h3>WhatsApp Business</h3><span className={meta.ready.whatsapp ? 'chip ok' : 'chip'}>{meta.ready.whatsapp ? 'Connected' : 'Not set up'}</span></div>
            <div className="form">{sec('whatsapp_token', 'Access token')}{T('whatsapp.phone_number_id', 'Phone number ID')}{T('whatsapp.bill_template', 'Template for customer bills', { hint: 'Body: “Thanks for visiting {{1}}. Bill {{2}} for Rs {{3}}: {{4}}”' })}
              {T('whatsapp.alert_template', 'Template for alerts', { hint: 'Body: “{{1}} at {{2}}. {{3}}” Leave empty to send plain text, which only arrives within 24 hours of you messaging this number.' })}
              {T('whatsapp.report_template', 'Template for summaries', { hint: 'Five values: title, headline, score, alerts, average bill' })}{T('whatsapp.country_code', 'Country code for 10-digit numbers')}</div>
            <div className="row"><button className="btn sm" disabled={busy || !meta.ready.whatsapp} onClick={() => test('whatsapp')}>Send me a test</button></div></div>
            <div className="card" style={{ background: 'var(--bg)', boxShadow: 'none' }}><div className="row between"><h3>Telegram</h3><span className={meta.ready.telegram ? 'chip ok' : 'chip'}>{meta.ready.telegram ? 'Connected' : 'Not set up'}</span></div>
              <div className="form">{sec('telegram_token', 'Bot token', 'from @BotFather')}</div><div className="row"><button className="btn sm" disabled={busy || !meta.ready.telegram} onClick={() => test('telegram')}>Send me a test</button></div></div>
            <div className="card" style={{ background: 'var(--bg)', boxShadow: 'none' }}><div className="row between"><h3>Email</h3><span className={meta.ready.email ? 'chip ok' : 'chip'}>{meta.ready.email ? 'Connected' : 'Not set up'}</span></div>
              <div className="form">{T('smtp.host', 'Mail server', { ph: 'smtp.gmail.com' })}{T('smtp.port', 'Port', { type: 'number' })}{T('smtp.user', 'Login')}{sec('smtp_password', 'Password or app password')}{T('smtp.sender', 'Send from')}
                <Field label="Security"><select value={cfg.smtp.tls} onChange={(e) => set('smtp.tls', e.target.value)}><option value="starttls">STARTTLS (port 587)</option><option value="ssl">SSL (port 465)</option><option value="none">None (local only)</option></select></Field></div>
              <div className="row"><button className="btn sm" disabled={busy || !meta.ready.email} onClick={() => test('email')}>Send me a test</button></div></div>
            {(state!.outbox.failed > 0) && <div className="row"><span className="chip bad">{state!.outbox.failed} message(s) could not be delivered</span><button className="btn sm" onClick={() => run(() => api('/api/outbox/retry', {}), 'Trying again')}>Try again</button></div>}</div>
        </Section>
        <Section id="reports" title="Reports" sub="Summaries are sent once each, even if the computer was off at the time.">
          <div className="form">{C('reports.eod', 'Daily summary')}{T('reports.eod_time', 'Send at', { type: 'time' })}{C('reports.weekly', 'Weekly summary')}
            <div className="row"><Field label="Day"><select value={cfg.reports.weekly_day} onChange={(e) => set('reports.weekly_day', +e.target.value)}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>{T('reports.weekly_time', 'At', { type: 'time' })}</div>
            {C('reports.monthly', 'Monthly summary (on the 1st)')}{T('reports.monthly_time', 'Send at', { type: 'time' })}<Field label="Send reports to" wide>{list('reports', 'channels')}</Field></div>
          <div className="row"><button className="btn sm" disabled={busy} onClick={() => run(async () => { await api('/api/owner/send-summary', {}) }, 'Today’s summary is on its way')}>Send today’s summary now</button></div>
        </Section>
        <Section id="payment" title="UPI and rewards" sub="The QR at the counter pays straight into this UPI ID. We never see or hold the money.">
          <div className="form">{T('payment.upi_id', 'Shop UPI ID', { hint: 'Looks like boomerang@okbank. Scan the QR with your own phone once to check it.', ph: 'shopname@bank' })}{T('payment.payee', 'Name shown when paying', { hint: 'Leave empty to use the shop name.' })}
            {T('loyalty.every', 'Boomerang Club: reward every', { type: 'number', hint: 'Visits. Customers who give a number earn a stamp per bill.' })}{T('loyalty.reward', 'Reward', { hint: 'Staff give this by hand when the counter shows “Club reward due”.' })}</div></Section>
        <Section id="voice" title="Counter microphone" sub="Counter speech checking runs locally on this computer, without the internet.">
          <div className="row">{C('sop.listen', 'Check the counter script by voice')}</div>
          <Field label="Notice shown to staff before the counter microphone starts"><textarea rows={2} value={cfg.staff_notice} onChange={(e) => set('staff_notice', e.target.value)} /></Field>
          {C('sop.notice_acknowledged', 'I have told my staff about the counter microphone')}
        </Section>
        <Section id="camera" title="Camera" sub="A USB webcam, or the shop’s CCTV camera over RTSP. Needs ffmpeg for CCTV.">
          <div className="form"><Field label="Source"><select value={cfg.camera.source} onChange={(e) => set('camera.source', e.target.value)}><option value="webcam">This computer’s webcam</option><option value="rtsp">Shop CCTV (RTSP)</option></select></Field>
            {cfg.camera.source === 'rtsp' && sec('rtsp_url', 'Camera address', 'rtsp://user:password@192.168.1.64:554/stream1')}</div>
        </Section>
        <HqLink />
      </div>
      {dirty && <div className="savebar" style={{ gridColumn: '1 / -1' }}><span>You have unsaved changes</span><div className="row"><button className="btn ghost" style={{ color: '#fff' }} onClick={() => api('/api/settings').then(load)}>Discard</button><button className="btn primary" disabled={busy} onClick={save}>Save changes</button></div></div>}
    </div>
  )
}
