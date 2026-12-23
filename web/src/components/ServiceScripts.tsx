import { useState } from 'react'
import { useLive } from '../live'
import { type MicStatus } from '../voice/counterMic'
import { useVoice } from '../voice/VoiceContext'

const STATUS_LABEL: Record<MicStatus, string> = {
  ready: 'Microphone ready',
  starting: 'Starting mic…',
  listening: 'Listening',
  speech: 'Speech detected',
  recognised: 'Phrase recognised',
  updated: 'Checklist updated',
  denied: 'Permission denied',
  unavailable: 'Microphone unavailable',
  error: 'Microphone unavailable',
}

export const SCRIPT_CATEGORIES: { category: string; items: { key: string; label: string; example: string }[] }[] = [
  {
    category: 'Customer Greeting',
    items: [{ key: 'greeting', label: 'Greet guest', example: '“Welcome to Boomerang! How can I help you?”' }],
  },
  {
    category: 'Flavour Assistance',
    items: [{ key: 'offer', label: 'Suggest add-on', example: '“Would you like a crisp waffle cone or hot fudge topping?”' }],
  },
  {
    category: 'Order Confirmation',
    items: [{ key: 'total', label: 'Confirm total', example: '“Your total comes to ₹180.”' }],
  },
  {
    category: 'Customer Farewell',
    items: [
      { key: 'payment', label: 'Ask payment', example: '“Would you like to pay by UPI, cash, or card?”' },
      { key: 'thanks', label: 'Say thank you', example: '“Thank you! Enjoy your scoop and see you again!”' },
    ],
  },
]

export function ServiceScripts() {
  const { pub } = useLive()
  const mic = useVoice()
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const allItems = SCRIPT_CATEGORIES.flatMap((c) => c.items)
  const hitsCount = allItems.filter((i) => mic.said.has(i.key)).length
  const toggleGroup = (category: string) =>
    setExpanded((cur) => ({ ...cur, [category]: !cur[category] }))

  return (
    <section className="g-card" aria-label="Service Scripts" style={{ gap: 16 }}>
      <div className="row between" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>Service Scripts</h3>
        <div className="row" style={{ gap: 6 }}>
          <span className="g-pill pink">{hitsCount}/{allItems.length} heard</span>
          <span className={`g-pill ${mic.state === 'on' ? 'pistachio' : mic.state === 'error' ? 'danger' : 'peach'}`}>
            {mic.state === 'on' ? 'Mic On' : mic.state === 'error' ? 'Mic Error' : 'Mic Off'}
          </span>
        </div>
      </div>

      {pub!.sop.listen ? (
        <div className="g-mic-panel">
          <div className="row between" style={{ gap: 10 }}>
            <span
              className={mic.state === 'on' ? 'g-dot' : mic.state === 'error' ? 'g-dot bad' : 'g-dot off'}
              role="status"
              style={{ fontSize: 13 }}
            >
              {STATUS_LABEL[mic.status]}
            </span>
            {mic.state === 'on' ? (
              <button type="button" className="g-btn sm" onClick={mic.stop}>Stop mic</button>
            ) : (
              <button
                type="button"
                className="g-btn primary sm"
                disabled={mic.state === 'starting'}
                onClick={mic.requestStart}
              >
                {mic.state === 'starting' ? 'Starting…' : mic.state === 'error' ? 'Retry mic' : 'Start mic'}
              </button>
            )}
          </div>
          <div className="row" style={{ gap: 10 }}>
            <span className="g-mute" style={{ fontSize: 11.5 }}>Level</span>
            <div className="g-mic-meter" aria-hidden>
              <i style={{ width: `${Math.min(100, Math.round(mic.level * 100))}%` }} />
            </div>
          </div>
          {mic.error && <p className="error" role="alert" style={{ margin: 0, fontSize: 12.5 }}>{mic.error}</p>}
        </div>
      ) : (
        <div className="g-pill peach" style={{ padding: '8px 12px', borderRadius: 12 }}>
          Voice scripts disabled in Owner Settings.
        </div>
      )}

      <div className="stack" style={{ gap: 12 }}>
        {SCRIPT_CATEGORIES.map((group) => {
          const open = !!expanded[group.category]
          const doneCount = group.items.filter((i) => mic.said.has(i.key)).length
          const allDone = doneCount === group.items.length
          return (
            <div key={group.category} className={`g-script-group${allDone ? ' hit' : ''}`}>
              <div className="row between" style={{ gap: 8 }}>
                <div className="row" style={{ gap: 8, minWidth: 0 }}>
                  <span style={{ fontWeight: 800, fontSize: 14.5, color: 'var(--g-cocoa-deep)' }}>
                    {group.category}
                  </span>
                  <span className={`g-pill ${allDone ? 'pistachio' : ''}`} style={{ fontSize: 11.5, padding: '2px 8px' }}>
                    {doneCount}/{group.items.length}
                  </span>
                </div>
                <button
                  type="button"
                  className="g-btn ghost sm"
                  aria-expanded={open}
                  onClick={() => toggleGroup(group.category)}
                  style={{ minHeight: 28, padding: '2px 10px', fontSize: 12 }}
                >
                  {open ? 'Hide' : 'Show more'}
                </button>
              </div>

              <div className="stack" style={{ gap: 6 }}>
                {group.items.map((item) => {
                  const hit = mic.said.has(item.key)
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="checkbox"
                      aria-checked={hit}
                      onClick={() => mic.toggleItem(item.key)}
                      className={`g-script-row${hit ? ' hit' : ''}`}
                      style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
                    >
                      <span
                        className={`g-pill ${hit ? 'pistachio' : ''}`}
                        style={{ minWidth: 26, justifyContent: 'center', padding: '1px 7px', fontSize: 12 }}
                      >
                        {hit ? '✓' : '○'}
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--g-cocoa-deep)' }}>{item.label}</div>
                        {open && (
                          <div className="g-mute" style={{ fontSize: 12.5, marginTop: 3 }}>
                            {item.example}
                          </div>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
