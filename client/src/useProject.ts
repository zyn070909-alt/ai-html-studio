import { useEffect, useRef, useState } from 'react'
import type { Project, ProjectState, SnapshotInfo } from '../../shared/types'
import { api, projectPath } from './api'

type Mutation = (current: ProjectState, path: string) => Promise<ProjectState>
type ThemeVars = Project['themeVars']
type OptimisticChange = { id: string; html: string } | { themeVars: ThemeVars }

export function useProject() {
  const [projects, setProjects] = useState<Project[]>([])
  const [state, setState] = useState<ProjectState | null>(null)
  const [loading, setLoading] = useState(true)
  const [mutating, setMutating] = useState(0)
  const [canUndo, setCanUndo] = useState(false)
  const [error, setError] = useState('')
  const current = useRef<ProjectState | null>(null)
  const generation = useRef(0)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const pending = useRef(new Map<string, string>())
  const pendingThemes = useRef(new Map<symbol, ThemeVars>())

  function fail(error: unknown) {
    setError(error instanceof Error ? error.message : '操作失败')
  }

  function apply(next: ProjectState) {
    const { project } = next
    current.current = next
    setState({
      project: pendingThemes.current.size ? {
        ...project, themeVars: Object.assign({}, project.themeVars, ...pendingThemes.current.values()),
      } : project,
      blocks: { ...next.blocks, ...Object.fromEntries(pending.current) },
    })
    setProjects(all => [project, ...all.filter(item => item.id !== project.id)])
  }

  async function load(id: string) {
    const ticket = ++generation.current
    setLoading(true)
    setError('')
    try {
      await queue.current
      const path = projectPath(id)
      const [next, history] = await Promise.all([api<ProjectState>(path), api<SnapshotInfo[]>(`${path}/snapshots`)])
      if (ticket !== generation.current) return false
      pending.current.clear()
      pendingThemes.current.clear()
      apply(next)
      setCanUndo(history.length > 0)
      localStorage.setItem('studio-project', id)
      return true
    } catch (error) {
      if (ticket === generation.current) fail(error)
      return false
    } finally {
      if (ticket === generation.current) setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    api<Project[]>('/projects').then(list => {
      if (!active) return
      setProjects(list)
      const id = localStorage.getItem('studio-project')
      const initial = list.find(project => project.id === id) ?? list[0]
      if (initial) void load(initial.id)
      else setLoading(false)
    }).catch(error => {
      if (!active) return
      fail(error)
      setLoading(false)
    })
    return () => { active = false }
  }, [])

  async function create(title: string, canvasWidth: Project['canvasWidth']) {
    setError('')
    try {
      const result = await api<ProjectState>('/projects', 'POST', { title, canvasWidth })
      return await load(result.project.id)
    } catch (error) {
      fail(error)
      return false
    }
  }

  async function remove(id: string) {
    setError('')
    try {
      await queue.current
      await api<void>(projectPath(id), 'DELETE')
      const remaining = projects.filter(item => item.id !== id)
      setProjects(remaining)
      if (current.current?.project.id === id) {
        generation.current++
        pending.current.clear()
        pendingThemes.current.clear()
        if (remaining[0]) {
          await load(remaining[0].id)
        } else {
          current.current = null
          setState(null)
          setCanUndo(false)
          localStorage.removeItem('studio-project')
        }
      }
      return true
    } catch (error) {
      fail(error)
      return false
    }
  }

  function mutate(operation: Mutation, optimistic?: OptimisticChange, onError = fail): Promise<ProjectState | undefined> {
    const before = current.current
    if (!before) return Promise.resolve(undefined)
    const projectId = before.project.id
    const ticket = generation.current
    const themeChange = Symbol()
    if (optimistic) {
      if ('themeVars' in optimistic) pendingThemes.current.set(themeChange, optimistic.themeVars)
      else pending.current.set(optimistic.id, optimistic.html)
      apply(before)
    }
    setMutating(count => count + 1)

    const run = async () => {
      const before = current.current
      if (!before || before.project.id !== projectId) return
      const path = projectPath(projectId)
      const clearOptimistic = () => {
        if (optimistic && 'id' in optimistic && pending.current.get(optimistic.id) === optimistic.html) pending.current.delete(optimistic.id)
        pendingThemes.current.delete(themeChange)
      }
      try {
        const next = await operation(before, path)
        clearOptimistic()
        if (ticket === generation.current) apply(next)
        else current.current = next
        try {
          const history = await api<SnapshotInfo[]>(`${path}/snapshots`)
          if (ticket === generation.current) setCanUndo(history.length > 0)
        } catch (error) {
          if (ticket === generation.current) fail(error)
        }
        return next
      } catch (error) {
        clearOptimistic()
        if (ticket === generation.current) {
          apply(before)
          onError(error)
        }
      }
    }
    const work = queue.current.then(run).finally(() => setMutating(count => count - 1))
    queue.current = work
    return work
  }

  function commit(id: string, html: string) {
    return mutate((_current, path) => api<ProjectState>(`${path}/blocks/${id}`, 'PUT', { html }), { id, html })
  }

  function changeTheme(values: ThemeVars) {
    const themeVars = { ...values }
    if (values['--bg-surface'] && current.current?.project.themeVars['--bg-secondary'] !== undefined) {
      themeVars['--bg-secondary'] = values['--bg-surface']
    }
    return mutate((current, path) => api<ProjectState>(path, 'PATCH', {
      themeVars: { ...current.project.themeVars, ...themeVars },
    }), { themeVars })
  }

  return { projects, state, loading, mutating, canUndo, error, setError, load, create, remove, mutate, commit, changeTheme }
}
