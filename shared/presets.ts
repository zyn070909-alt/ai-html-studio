export interface StylePreset {
  id: string
  name: string
  description: string
  themeVars: Record<string, string>
  promptGuidance: string
}

export const stylePresets: readonly StylePreset[] = [
  {
    id: 'japanese-editorial',
    name: '日式画报',
    description: '暖纸色、衬线标题与疏朗留白',
    themeVars: {
      '--bg-primary': '#f6f0e4', '--bg-secondary': '#eee4d4', '--text-primary': '#28221c',
      '--text-muted': '#6c5e50', '--accent': '#9a4735',
    },
    promptGuidance: '采用暖纸色和墨色，选用衬线标题（中文优先 Songti SC 或 Noto Serif CJK SC），布置宽页边距、疏朗段落、细分隔线和小字号图注。照片以编辑式裁切呈现，保留足够留白。',
  },
  {
    id: 'race-recap',
    name: '赛事战报',
    description: '高对比数据卡、大号数字与动态照片网格',
    themeVars: {
      '--bg-primary': '#151a1e', '--bg-secondary': '#242e36', '--text-primary': '#f6f8fa',
      '--text-muted': '#aebcc7', '--accent': '#d5ef79',
    },
    promptGuidance: '使用高对比度遥测风格和醒目强调色，重点数字用粗体和 tabular-nums。以清晰带单位的统计卡、分段时间和不等宽照片网格组织战报。仅呈现用户提供的比赛数据。',
  },
  {
    id: 'minimal-resume',
    name: '极简简历',
    description: '规整网格、清晰层级与结构化履历',
    themeVars: {
      '--bg-primary': '#ffffff', '--bg-secondary': '#f1f5f9', '--text-primary': '#152033',
      '--text-muted': '#506078', '--accent': '#2454a4',
    },
    promptGuidance: '保持规整网格、清晰标题层级和统一间距。用窄列对齐日期，宽列展示职位、机构和成果，形成结构化时间线。节制使用强调色，保持适合打印的对比度。',
  },
  {
    id: 'cinema-documentary',
    name: '电影纪实',
    description: '暗色电影质感、宽幅构图与字幕式图注',
    themeVars: {
      '--bg-primary': '#111111', '--bg-secondary': '#22201e', '--text-primary': '#f3eee6',
      '--text-muted': '#bdb2a2', '--accent': '#e3aa68',
    },
    promptGuidance: '构建低饱和暗色基调，采用宽幅（16:9 或 2.35:1）镜头构图和字幕式图注。以章节切换远景和细节，用节制的暖色强调时间、地点或引语。',
  },
]
