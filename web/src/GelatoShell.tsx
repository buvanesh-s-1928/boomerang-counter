import type { ReactNode } from 'react'
import { initials, useLive } from './live'
import { useVoice } from './voice/VoiceContext'

export type NavKey = '/owner' | '/owner/activity' | '/owner/bills' | '/owner/stock' | '/owner/finance' | '/scoops' | '/service' | '/flavours' | '/bills' | '/analysis' | '/floor'

const OWNER_NAV_ITEMS: { path: NavKey; label: string; icon: ReactNode }[] = [
  {
    path: '/owner',
    label: 'Overview',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="9" rx="2" />
        <rect x="14" y="3" width="7" height="5" rx="2" />
        <rect x="14" y="12" width="7" height="9" rx="2" />
        <rect x="3" y="16" width="7" height="5" rx="2" />
      </svg>
    ),
  },
  {
    path: '/owner/activity',
    label: 'Staff Activity',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
      </svg>
    ),
  },
  {
    path: '/owner/bills',
    label: 'Bill History',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2V3Z" />
        <path d="M9 8h6" />
        <path d="M9 12h6" />
        <path d="M9 16h4" />
      </svg>
    ),
  },
  {
    path: '/owner/stock',
    label: 'Stock & Flavours',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
        <path d="m3.3 7 8.7 5 8.7-5" />
        <path d="M12 22V12" />
      </svg>
    ),
  },
  {
    path: '/owner/finance',
    label: 'Analysis & Finance',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2v20" />
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </svg>
    ),
  },
  {
    path: '/floor',
    label: 'Floor Monitor',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
        <circle cx="12" cy="13" r="4" />
      </svg>
    ),
  },
]

const NAV_ITEMS: { path: Exclude<NavKey, '/floor' | '/owner' | '/owner/activity' | '/owner/bills' | '/owner/stock' | '/owner/finance'>; label: string; icon: ReactNode }[] = [
  {
    path: '/scoops',
    label: 'Scoops',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 11a5 5 0 0 1 10 0" />
        <path d="M6 11h12a1.5 1.5 0 0 1 0 3H6a1.5 1.5 0 0 1 0-3Z" />
        <path d="m8 14 4 8 4-8" />
      </svg>
    ),
  },
  {
    path: '/service',
    label: 'Service & Routines',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
        <path d="M8 21h8" />
      </svg>
    ),
  },
  {
    path: '/flavours',
    label: "Today's Flavours",
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="7" rx="2" />
        <rect x="14" y="3" width="7" height="7" rx="2" />
        <rect x="3" y="14" width="7" height="7" rx="2" />
        <rect x="14" y="14" width="7" height="7" rx="2" />
      </svg>
    ),
  },
  {
    path: '/bills',
    label: 'Bill History',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2V3Z" />
        <path d="M9 8h6" />
        <path d="M9 12h6" />
        <path d="M9 16h4" />
      </svg>
    ),
  },
  {
    path: '/analysis',
    label: 'Analysis',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 3v18h18" />
        <path d="M7 15v3" />
        <path d="M12 10v8" />
        <path d="M17 6v12" />
      </svg>
    ),
  },
]

function ParlourMark() {
  return (
    <svg viewBox="0 0 32 32" width="24" height="24" aria-hidden>
      <circle cx="16" cy="11" r="7.5" fill="#F3B7C3" stroke="#65483D" strokeWidth="1.8" />
      <circle cx="13.5" cy="8.5" r="1.5" fill="#FFF6EA" opacity="0.7" />
      <path d="M10.5 16.5h11L16 28.5l-5.5-12Z" fill="#F6D4A5" stroke="#65483D" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  )
}

export function GelatoShell({ active, title, subtitle, actions, children }: {
  active: NavKey
  title: string
  subtitle: string
  actions?: ReactNode
  children: ReactNode
}) {
  const { pub, state, go, signOut, online } = useLive()
  const voice = useVoice()
  const user = pub!.user!
  const navItems: { path: NavKey; label: string; icon: ReactNode }[] = user.role === 'owner' ? OWNER_NAV_ITEMS : NAV_ITEMS
  const alerts = state?.report.incidents.filter((i) => i.status === 'open' && new Date(i.ts * 1000).toDateString() === new Date().toDateString()) ?? []
  const critical = alerts.find((a) => a.severity === 'critical')

  return (
    <div className="gelato-app">
      <aside className="g-sidebar" aria-label="Parlour navigation">
        <a
          className="g-brand"
          href={user.role === 'owner' ? '/owner' : '/scoops'}
          onClick={(e) => { e.preventDefault(); go(user.role === 'owner' ? '/owner' : '/scoops') }}
        >
          <span className="g-brand-mark"><ParlourMark /></span>
          <span>
            <span className="g-brand-name" style={{ display: 'block' }}>{pub!.brand}</span>
            <span className="g-brand-tag" style={{ display: 'block' }}>Sweet moments, every scoop.</span>
          </span>
        </a>

        <nav className="g-nav" aria-label="Primary">
          {navItems.map((item) => (
            <a
              key={item.path}
              href={item.path}
              className="g-nav-item"
              aria-current={active === item.path ? 'page' : undefined}
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey) {
                  e.preventDefault()
                  go(item.path)
                }
              }}
            >
              <span className="g-nav-icon">{item.icon}</span>
              <span>{item.path === '/service' && user.role !== 'owner' ? 'Routines' : item.label}</span>
            </a>
          ))}
        </nav>

        <div className="g-sidebar-foot">
          <div className="g-status-row">
            <span className={online ? 'g-dot' : 'g-dot bad'}>{online ? 'Live' : 'Offline'}</span>
            {user.role === 'owner' ? (
              <span className={pub!.speech.ears ? 'g-dot' : 'g-dot off'}>Mic Engine</span>
            ) : (
              <span className={voice.state === 'on' ? 'g-dot' : voice.state === 'error' ? 'g-dot bad' : 'g-dot off'}>
                {voice.state === 'on' ? 'Listening' : voice.state === 'error' ? 'Mic Error' : 'Mic Off'}
              </span>
            )}
          </div>

          {user.role !== 'owner' && voice.enabled && (
            <div
              className="row between"
              aria-label="Persistent voice control"
              style={{
                padding: '7px 10px',
                borderRadius: 12,
                background: voice.state === 'on' ? 'var(--g-pistachio-soft)' : voice.state === 'error' ? '#FDE7EA' : 'var(--g-cream)',
                border: `1px solid ${voice.state === 'on' ? 'var(--g-pistachio)' : voice.state === 'error' ? '#F0AAB3' : 'var(--g-border)'}`,
                gap: 6,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--g-cocoa-deep)' }}>
                {voice.state === 'on' ? 'Voice Listening' : voice.state === 'starting' ? 'Starting…' : voice.state === 'error' ? 'Permission Needed' : 'Voice Inactive'}
              </span>
              {voice.state === 'on' ? (
                <button type="button" className="g-btn sm" style={{ minHeight: 26, padding: '2px 9px', fontSize: 11.5 }} onClick={voice.stop}>
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  className="g-btn primary sm"
                  disabled={voice.state === 'starting'}
                  style={{ minHeight: 26, padding: '2px 9px', fontSize: 11.5 }}
                  onClick={voice.requestStart}
                >
                  {voice.state === 'error' ? 'Retry' : 'Start'}
                </button>
              )}
            </div>
          )}

          {user.role !== 'owner' && (
            <a
              href="/floor"
              className="g-floor-link"
              aria-current={active === '/floor' ? 'page' : undefined}
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey) {
                  e.preventDefault()
                  go('/floor')
                }
              }}
            >
              <span>Floor Monitor</span>
              <span aria-hidden>→</span>
            </a>
          )}

          <div className="g-user-box">
            <span className="g-avatar">{initials(user.name)}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.name}</div>
              <div className="g-mute" style={{ fontSize: 11.5, textTransform: 'capitalize' }}>{user.role}</div>
            </div>
            <button className="g-btn ghost sm" onClick={signOut}>Sign out</button>
          </div>
        </div>
      </aside>

      <main className="g-main">
        {!online && (
          <div className="g-pill danger" style={{ padding: '10px 14px', borderRadius: 14 }}>
            Lost connection to the shop computer. Reconnecting automatically…
          </div>
        )}
        {critical && (
          <div className="g-pill danger" style={{ padding: '10px 14px', borderRadius: 14, justifyContent: 'space-between', width: '100%' }}>
            <span><strong>Attention:</strong> {critical.title}</span>
            {user.role === 'owner' && (
              <button className="g-btn sm" onClick={() => go('/owner/finance')}>Review in Analysis</button>
            )}
          </div>
        )}

        <header className="g-header">
          <div>
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>
          {actions && <div className="row">{actions}</div>}
        </header>

        {children}
      </main>
    </div>
  )
}
