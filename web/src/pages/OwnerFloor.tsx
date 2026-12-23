import { useCallback, useEffect, useState } from 'react'
import Floor from '../Floor'
import { GelatoShell } from '../GelatoShell'
import { api, useEvents } from '../live'

type Branch = { id: number; code: string; name: string; address: string; is_primary: number }

export default function OwnerFloor() {
  const [branchParam, setBranchParam] = useState<string>(() => sessionStorage.getItem('owner_branch') || '1')
  const [branches, setBranches] = useState<Branch[]>([])

  const loadBranches = useCallback(() => {
    api<{ branches: Branch[] }>('/api/owner/branches')
      .then((res) => setBranches(res.branches))
      .catch(() => {})
  }, [])

  useEffect(loadBranches, [loadBranches])
  useEvents((e) => {
    if (e.type === 'changed') loadBranches()
  })

  const selectBranch = (val: string) => {
    sessionStorage.setItem('owner_branch', val)
    setBranchParam(val)
  }

  return (
    <GelatoShell
      active="/floor"
      title="Floor Monitor"
      subtitle="Monitor shop activity, served orders and floor operations."
      actions={
        <label className="row" style={{ gap: 8 }}>
          <span className="g-mute" style={{ fontSize: 12.5, fontWeight: 700 }}>Branch:</span>
          <select
            aria-label="Select store branch"
            style={{ width: 'auto', minWidth: 220 }}
            value={branchParam}
            onChange={(e) => selectBranch(e.target.value)}
          >
            {branches.map((b) => (
              <option key={b.id} value={String(b.id)}>
                {b.name} ({b.code})
              </option>
            ))}
            {branches.length > 1 && <option value="all">All Branches ({branches.length})</option>}
          </select>
        </label>
      }
    >
      <div className="g-floor-scope">
        <Floor branchId={branchParam} showStageHeader />
      </div>
    </GelatoShell>
  )
}
