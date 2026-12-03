import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ProjectState } from '../../shared/types.js'
import { assetsPath, createProject, deleteProject } from './store.js'

export function makeDemo(repositoryRoot: string) {
  const id = 'demo-race-recap'
  const image = (filename: string) => `/api/projects/${id}/assets/${filename}`
  const now = new Date().toISOString()
  const state: ProjectState = {
    project: {
      id, title: '山野接力 · 赛事回顾', canvasWidth: 750,
      themeVars: {
        '--bg-primary': '#f3f3e7',
        '--bg-surface': '#dce5cb',
        '--text-primary': '#243126',
        '--text-muted': '#526044',
        '--accent': '#4c603e',
        '--border': '#abb29b',
        '--race-lime': '#d5ef79',
      },
      blockOrder: ['cover', 'race-data', 'photo-wall', 'finish'],
      blockTitles: { cover: '封面', 'race-data': '赛事数据', 'photo-wall': '照片墙', finish: '终点寄语' },
      sliceLines: [], createdAt: now, updatedAt: now,
      assets: [
        { id: 'road', filename: 'road.svg', originalName: '山脊赛道.svg', width: 750, height: 490, caption: '山脊公路与远处的峰线' },
        { id: 'elevation', filename: 'elevation.svg', originalName: '赛道海拔.svg', width: 650, height: 190, caption: '42 公里赛道海拔示意' },
        { id: 'checkpoint', filename: 'checkpoint.svg', originalName: '山间补给点.svg', width: 550, height: 380, caption: '林间补给点与跑者' },
      ],
    },
    blocks: {
      cover: `<section data-block-id="cover" class="relative isolate overflow-hidden bg-[#18211d] text-white">
  <img src="${image('road.svg')}" alt="山脊公路与晨光" class="absolute inset-0 -z-20 h-full w-full object-cover">
  <div class="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-t from-[#101713] via-[#101713]/45 to-[#101713]/15"></div>
  <div class="pointer-events-none [&_h1]:pointer-events-auto [&_p]:pointer-events-auto [&_span]:pointer-events-auto flex min-h-[490px] flex-col justify-between px-12 pt-9 pb-11">
    <div class="flex items-center justify-between font-mono text-[13px] tracking-[0.22em] text-[var(--race-lime)]">
      <span>RIDGELINE RELAY</span><span>RACE REPORT / 2026</span>
    </div>
    <div>
      <p class="mb-4 font-mono text-[13px] tracking-[0.28em] text-[var(--race-lime)]">浙江 · 莫干山</p>
      <h1 class="text-[88px] leading-[1.03] font-black tracking-[-0.075em]">山野接力</h1>
      <div class="mt-6 flex items-center justify-between border-t border-white/35 pt-4">
        <p class="text-lg tracking-[0.15em]">一场沿着山脊展开的奔跑</p><span class="font-mono text-sm">11 / 21</span>
      </div>
    </div>
  </div>
</section>`,
      'race-data': `<section data-block-id="race-data" class="bg-[var(--bg-primary)] px-12 py-10 text-[var(--text-primary)]">
  <div class="mb-7 flex items-end justify-between border-b border-[var(--border)] pb-4">
    <h2 class="text-4xl font-extrabold tracking-tight">赛道速览</h2>
    <span class="font-mono text-xs tracking-[0.18em] text-[var(--accent)]">COURSE PROFILE</span>
  </div>
  <div class="mb-7 grid grid-cols-3 gap-6">
    <div><p class="text-5xl font-black tracking-tighter">42<span class="ml-1 text-lg">km</span></p><p class="mt-1 text-sm text-[var(--text-muted)]">赛道全长</p></div>
    <div><p class="text-5xl font-black tracking-tighter">1,680<span class="ml-1 text-lg">m</span></p><p class="mt-1 text-sm text-[var(--text-muted)]">累计爬升</p></div>
    <div><p class="text-5xl font-black tracking-tighter">64<span class="ml-1 text-lg">队</span></p><p class="mt-1 text-sm text-[var(--text-muted)]">接力队伍</p></div>
  </div>
  <img src="${image('elevation.svg')}" class="w-full rounded-md object-cover" alt="赛道海拔概况">
</section>`,
      'photo-wall': `<section data-block-id="photo-wall" class="bg-[var(--bg-surface)] px-12 py-11 text-[var(--text-primary)]">
  <h2 class="mb-6 text-4xl font-extrabold tracking-tight">赛道剪影</h2>
  <div class="grid grid-cols-2 gap-4">
    <figure><img src="${image('checkpoint.svg')}" class="h-52 w-full object-cover" alt="松林中的补给点"><figcaption class="mt-3 text-sm text-[var(--text-muted)]">松林补给点，18 公里</figcaption></figure>
    <figure><img src="${image('road.svg')}" class="h-52 w-full object-cover" alt="山脊转弯"><figcaption class="mt-3 text-sm text-[var(--text-muted)]">山脊转弯，32 公里</figcaption></figure>
  </div>
</section>`,
      finish: `<section data-block-id="finish" class="border-t border-[var(--border)] bg-[var(--bg-primary)] px-12 py-16 text-[var(--text-primary)]">
  <p class="mb-4 font-mono text-sm tracking-[0.25em] text-[var(--accent)]">FINISH LINE</p>
  <h2 class="text-5xl font-extrabold tracking-tight">下一段山路见。</h2>
  <p class="mt-6 max-w-xl text-lg leading-relaxed text-[var(--text-muted)]">谢谢每一位交棒的跑者、守候在补给点的志愿者，以及沿途为我们加油的人。</p>
</section>`,
    },
  }
  createProject(state)
  try {
    for (const asset of state.project.assets) {
      copyFileSync(join(repositoryRoot, 'server', 'demo', 'assets', asset.filename), join(assetsPath(id), asset.filename))
    }
  } catch (error) {
    deleteProject(id)
    throw error
  }
}
