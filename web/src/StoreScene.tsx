/** A drawn counter, used when there is no camera. It is always labelled as simulated. */
export function StoreScene({ phone, inside }: { phone: boolean; inside: number }) {
  return (
    <svg className="scene" viewBox="0 0 640 480" role="img" aria-label={`Simulated store view${phone ? ', staff member holding a phone' : ''}`}>
      <rect width="640" height="480" fill="#4a3355" /><rect y="330" width="640" height="150" fill="#38253f" />
      <rect x="60" y="60" width="520" height="70" rx="6" fill="#5d4469" />
      {['#f59e1b', '#e8537a', '#ddE6d5', '#6b2a6e', '#e3b64b', '#b07b4a'].map((c, i) => <circle key={c} cx={110 + i * 84} cy="95" r="20" fill={c} />)}
      <g transform="translate(400 150)"><circle cx="50" cy="36" r="34" fill="#c98d6b" /><path d="M14 26a36 36 0 0172 0z" fill="#f7f2f4" /><path d="M-6 200c0-90 22-120 56-120s56 30 56 120z" fill="#d4145a" /></g>
      {phone && <g><path d="M420 290 L380 250" stroke="#c98d6b" strokeWidth="20" strokeLinecap="round" /><rect x="360" y="205" width="34" height="58" rx="5" fill="#111" stroke="#9fd5ff" strokeWidth="3" />
        <rect x="350" y="195" width="54" height="78" fill="none" stroke="#ffd34d" strokeWidth="4" /><rect x="350" y="169" width="78" height="26" fill="#ffd34d" /><text x="358" y="188" fontSize="18" fontWeight="600" fill="#2a1233">Phone</text></g>}
      <rect x="330" y="330" width="310" height="28" fill="#e9dfe9" /><rect x="345" y="358" width="295" height="122" fill="#b89fc0" />
      {inside > 0 && <g className="walkin"><circle cx="150" cy="222" r="34" fill="#a8734f" /><path d="M92 420c0-110 24-150 58-150s58 40 58 150z" fill="#f5a81c" /></g>}
    </svg>
  )
}
