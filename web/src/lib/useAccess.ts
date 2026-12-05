import { useEffect, useState } from 'react'
import { loadAccess, type Access } from './review'

// Last known access per project, so the top bar doesn't flicker between
// pages. It's refreshed on every mount; RLS is what actually enforces access.
const cache = new Map<string, Access>()

// The signed-in user's access to a project (null while loading the first time).
export function useAccess(projectId: string) {
  const [access, setAccess] = useState<Access | null>(cache.get(projectId) ?? null)
  useEffect(() => {
    let live = true
    loadAccess(projectId).then((a) => {
      cache.set(projectId, a)
      if (live) setAccess(a)
    })
    return () => {
      live = false
    }
  }, [projectId])
  return access
}
