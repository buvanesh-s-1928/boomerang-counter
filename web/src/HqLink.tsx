import { useEffect, useState } from 'react'
import { api, useLive } from './live'
import { useAction } from './ui'

type Status = { configured: boolean; last_ok: number | null; error: string }

/** Branch side of head office: where to send the daily summary, and a button to send it now. */
export default function HqLink() {
  const { toast } = useLive(), { busy, run } = useAction(toast)
  const [url, setUrl] = useState(''), [on, setOn] = useState(false), [key, setKey] = useState(''), [st, setSt] = useState<Status | null>(null), [keySet, setKeySet] = useState(false)
  const load = () => { api('/api/settings').then((c) => { setUrl(c.hq.url); setOn(c.hq.enabled); setKeySet(!!c.secrets_set.hq_key) }); api<Status>('/api/hq/status').then(setSt) }
  useEffect(load, [])
  const save = () => run(async () => { await api('/api/settings', { hq: { enabled: on, url }, ...(key ? { secrets: { hq_key: key } } : {}) }, 'PUT'); setKey(''); load() }, 'Head office saved')
  return (
    <section className="card"><h3>Head office</h3><p className="sub">For shops that belong to a chain. Every few minutes this shop sends head office its daily totals: sales, service scores, cash and routines. Video, audio and customer phone numbers never leave the shop.</p>
      <label className="check"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />Send daily totals to head office</label>
      <div className="mform"><label className="field">Head office address<input placeholder="https://hq.example.com" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
        <label className="field">Shop key (from head office){keySet && ' – already saved'}<input type="password" autoComplete="off" placeholder={keySet ? 'Leave empty to keep the saved key' : 'Paste the key'} value={key} onChange={(e) => setKey(e.target.value)} /></label></div>
      <div className="row"><button className="btn primary" disabled={busy} onClick={save}>Save</button>
        <button className="btn" disabled={busy || !st?.configured} onClick={() => run(async () => { await api('/api/hq/sync', {}); load() }, 'Sent to head office')}>Send now</button>
        {st?.last_ok && !st.error && <span className="chip ok">Last sent {new Date(st.last_ok * 1000).toLocaleTimeString('en-IN')}</span>}
        {st?.error && <span className="chip bad">{st.error}</span>}</div></section>
  )
}
