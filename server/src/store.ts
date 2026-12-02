import { randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Project, ProjectState, SnapshotInfo, StudioConfig } from '../../shared/types.js'

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export const root = resolve(process.env.STUDIO_STORAGE_ROOT || process.cwd())
export const projectsPath = join(root, 'projects')
const configPath = join(root, 'data', 'config.json')
const defaultConfig: StudioConfig = {
  baseUrl: 'https://api.deepseek.com', apiKey: '', model: 'deepseek-chat',
  exportScale: 2, exportFormat: 'png',
}

const workspaceScope = new AsyncLocalStorage<string>()
export const defaultWorkspace = 'default'
export const safeWorkspace = (id: string) => /^[a-zA-Z0-9_-]{8,64}$/.test(id)
export const inWorkspace = <T>(id: string, work: () => T) => workspaceScope.run(id, work)
export const currentWorkspace = () => workspaceScope.getStore() ?? defaultWorkspace
function workspacePath() {
  // Escape uppercase letters so case-insensitive filesystems keep tokens distinct.
  const name = currentWorkspace().replace(/[A-Z]/g, letter => `~${letter.toLowerCase()}`)
  const directory = join(projectsPath, name)
  if (existsSync(join(directory, 'project.json'))) throw new HttpError(400, '工作区标识无效')
  return directory
}
const projectPath = (id: string) => {
  const scoped = join(workspacePath(), id)
  const legacy = join(projectsPath, id)
  return currentWorkspace() === defaultWorkspace && !existsSync(join(scoped, 'project.json')) ? legacy : scoped
}
const blocksPath = (id: string) => join(projectPath(id), 'blocks')
const snapshotsPath = (id: string) => join(projectPath(id), 'snapshots')
export const assetsPath = (id: string) => join(projectPath(id), 'assets')
export const safeId = (id: string) => /^[a-z0-9][a-z0-9-]{0,79}$/.test(id)
const projectFile = (id: string) => join(projectPath(id), 'project.json')

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

export function writeAtomic(path: string, data: string | Buffer) {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, data, { mode: 0o600 })
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}

const writeJson = (path: string, data: unknown) => writeAtomic(path, JSON.stringify(data, null, 2) + '\n')

export function initStorage() {
  mkdirSync(projectsPath, { recursive: true })
  mkdirSync(join(root, 'data'), { recursive: true })
  if (!existsSync(configPath)) writeJson(configPath, defaultConfig)
}

export const getConfig = (): StudioConfig => ({ ...defaultConfig, ...readJson<StudioConfig>(configPath) })
export const saveConfig = (config: StudioConfig) => writeJson(configPath, config)

export function listProjects(): Project[] {
  const directories = currentWorkspace() === defaultWorkspace ? [projectsPath, workspacePath()] : [workspacePath()]
  const ids = new Set(directories.flatMap(directory => (existsSync(directory) ? readdirSync(directory, { withFileTypes: true }) : [])
    .filter(entry => entry.isDirectory() && safeId(entry.name) && existsSync(join(directory, entry.name, 'project.json')))
    .map(entry => entry.name)))
  return [...ids].map(id => readJson<Project>(projectFile(id)))
    .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))
}

export function seedWorkspace(seed: () => void) {
  const directory = workspacePath()
  const marker = join(directory, '.initialized')
  if (existsSync(marker)) return
  mkdirSync(directory, { recursive: true })
  if (listProjects().length === 0) seed()
  writeAtomic(marker, '')
}

export function checkAssetQuota(incomingBytes: number) {
  let total = incomingBytes
  for (const project of listProjects()) {
    const directory = assetsPath(project.id)
    for (const file of readdirSync(directory, { withFileTypes: true })) {
      if (file.isFile()) total += statSync(join(directory, file.name)).size
    }
  }
  if (total > 50 * 1024 * 1024) throw new HttpError(400, '每个工作区的素材总大小不能超过 50 MB')
}

export function readProject(id: string): ProjectState {
  if (!safeId(id) || !existsSync(projectFile(id))) throw new HttpError(404, '找不到项目')
  const project = readJson<Project>(projectFile(id))
  const blocks = Object.fromEntries(project.blockOrder.map(blockId => [
    blockId, readFileSync(join(blocksPath(id), `${blockId}.html`), 'utf8'),
  ]))
  return { project, blocks }
}

export function createProject(state: ProjectState) {
  const { id } = state.project
  if (listProjects().length >= 30) throw new HttpError(400, '每个工作区最多可创建 30 个项目')
  mkdirSync(workspacePath(), { recursive: true })
  mkdirSync(projectPath(id))
  try {
    for (const directory of [blocksPath(id), assetsPath(id), snapshotsPath(id)]) mkdirSync(directory)
    persist(state)
  } catch (error) {
    rmSync(projectPath(id), { force: true, recursive: true })
    throw error
  }
}

export function deleteProject(id: string) {
  readProject(id)
  rmSync(projectPath(id), { recursive: true })
}

function persist(state: ProjectState, previous?: ProjectState) {
  const { id, blockOrder } = state.project
  for (const blockId of blockOrder) {
    if (state.blocks[blockId] !== previous?.blocks[blockId]) {
      writeAtomic(join(blocksPath(id), `${blockId}.html`), state.blocks[blockId])
    }
  }
  writeJson(projectFile(id), state.project)
}

function removeObsoleteBlocks(previous: ProjectState, next: ProjectState) {
  for (const blockId of previous.project.blockOrder) {
    if (!Object.hasOwn(next.blocks, blockId)) {
      rmSync(join(blocksPath(next.project.id), `${blockId}.html`), { force: true })
    }
  }
}

interface Snapshot extends SnapshotInfo { state: ProjectState }

export function listSnapshots(id: string): SnapshotInfo[] {
  readProject(id)
  return readdirSync(snapshotsPath(id))
    .filter(name => name.endsWith('.json'))
    .sort((a, b) => b.localeCompare(a))
    .map(name => {
      const snapshot = readJson<Snapshot>(join(snapshotsPath(id), name))
      return { id: snapshot.id, createdAt: snapshot.createdAt, label: snapshot.label }
    })
}

let lastSnapshotTime = 0

function snapshot(previous: ProjectState, label: string) {
  const createdAt = new Date().toISOString()
  lastSnapshotTime = Math.max(Date.now(), lastSnapshotTime + 1)
  const id = `${lastSnapshotTime}-${randomUUID()}`
  const path = join(snapshotsPath(previous.project.id), `${id}.json`)
  writeJson(path, { id, label, createdAt, state: previous } satisfies Snapshot)
  return { id, path }
}

export function saveProject(next: ProjectState, previous: ProjectState, label?: string): ProjectState
export function saveProject(next: ProjectState, previous: ProjectState, label: string, includeSnapshotId: true): {
  state: ProjectState
  snapshotId: string
}
export function saveProject(next: ProjectState, previous: ProjectState, label?: string, includeSnapshotId = false) {
  if (!includeSnapshotId && JSON.stringify(next) === JSON.stringify(previous)) return previous
  next.project.updatedAt = new Date().toISOString()
  const savedSnapshot = label ? snapshot(previous, label) : undefined
  try {
    persist(next, previous)
  } catch (error) {
    persist(previous, next)
    removeObsoleteBlocks(next, previous)
    if (savedSnapshot) rmSync(savedSnapshot.path, { force: true })
    throw error
  }
  removeObsoleteBlocks(previous, next)
  return includeSnapshotId && savedSnapshot ? { state: next, snapshotId: savedSnapshot.id } : next
}

function snapshotFile(id: string, snapshotId: string) {
  if (!safeId(snapshotId)) throw new HttpError(404, '找不到快照')
  const path = join(snapshotsPath(id), `${snapshotId}.json`)
  if (!existsSync(path)) throw new HttpError(404, '找不到快照')
  return path
}

export function restoreSnapshot(id: string, snapshotId: string) {
  const previous = readProject(id)
  const { state, label } = readJson<Snapshot>(snapshotFile(id, snapshotId))
  return saveProject(state, previous, `恢复快照：${label}`)
}

export function undoProject(id: string) {
  const previous = readProject(id)
  const latest = listSnapshots(id)[0]
  if (!latest) throw new HttpError(409, '没有可撤销的操作')
  const path = snapshotFile(id, latest.id)
  const { state } = readJson<Snapshot>(path)
  const restored = saveProject(state, previous)
  rmSync(path)
  return restored
}
