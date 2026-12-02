export const canvasWidths = [750, 1080, 1200] as const
export type CanvasWidth = typeof canvasWidths[number]

export interface Asset {
  id: string
  filename: string
  originalName: string
  width?: number
  height?: number
  caption?: string
}

export interface Project {
  id: string
  title: string
  canvasWidth: CanvasWidth
  themeVars: Record<string, string>
  blockOrder: string[]
  blockTitles: Record<string, string>
  sliceLines: number[]
  assets: Asset[]
  createdAt: string
  updatedAt: string
}

export interface ProjectState {
  project: Project
  blocks: Record<string, string>
}

export interface SnapshotInfo {
  id: string
  createdAt: string
  label: string
}

export interface StudioConfig {
  baseUrl: string
  apiKey: string
  model: string
  exportScale: 2 | 3
  exportFormat: 'png' | 'pdf' | 'html'
}
