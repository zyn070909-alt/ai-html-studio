import { Palette, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { defaultColorVars, defaultFontVars, studioFonts } from '../../shared/render'
import type { Project } from '../../shared/types'
import { useDismissPopover } from './Popover'

type ThemeVars = Project['themeVars']
type ColorKey = Exclude<keyof typeof defaultColorVars, '--border'>

const colorFields: { key: ColorKey; label: string }[] = [
  { key: '--bg-primary', label: '主背景' },
  { key: '--bg-surface', label: '辅助底色' },
  { key: '--text-primary', label: '主文字' },
  { key: '--text-muted', label: '次要文字' },
  { key: '--accent', label: '强调色' },
]

const paletteGroups = [
  { name: '浅色纸感', palettes: [
    ['暖白画报', '#f6f0e4', '#eee4d4', '#28221c', '#6c5e50', '#9a4735', '#d9ccba'],
    ['米杏文学', '#f7ecdc', '#eddbc4', '#3a2b20', '#6f5945', '#8c452e', '#d9c2a5'],
    ['淡粉手账', '#fbf2f0', '#f3e2e3', '#39262d', '#725562', '#9b3858', '#e0c5ce'],
    ['月白青瓷', '#f1f6f4', '#e2eeea', '#233a37', '#526762', '#306d65', '#c7dbd6'],
    ['浅灰建筑', '#f2f3f4', '#e4e7eb', '#222830', '#525f6f', '#355279', '#cdd3da'],
    ['奶油复古', '#fcf5dc', '#f1e5bb', '#3b3023', '#6c5840', '#87521c', '#dfcca0'],
  ] },
  { name: '艺术莫兰迪', palettes: [
    ['鼠尾草绿', '#e2e8db', '#d1dccb', '#28352a', '#4c5b50', '#3b634d', '#b8c7b8'],
    ['雾霾蓝灰', '#dde6ed', '#cbd8e3', '#223241', '#495d72', '#375e84', '#afc2d2'],
    ['陶土暖橘', '#efd8c9', '#e4c1ad', '#422d27', '#744e43', '#8b402d', '#d2a593'],
    ['焦糖拿铁', '#e8d8c7', '#dac5af', '#382b25', '#654d40', '#794523', '#c7aa90'],
    ['薰衣草灰', '#e5dfea', '#d7cce2', '#302737', '#5c4e68', '#704882', '#c3b4d0'],
    ['复古报纸', '#e9e5d7', '#dcd6c2', '#2c2b23', '#5d5848', '#84533f', '#c0b8a0'],
  ] },
  { name: '深色氛围', palettes: [
    ['暗夜胶片', '#171615', '#272421', '#f4efe8', '#c4b8a9', '#e4ad70', '#594e43'],
    ['黑金杂志', '#15130f', '#282219', '#fff6df', '#d0bfa4', '#f2cc76', '#655438'],
    ['深海墨蓝', '#182637', '#25384e', '#eff5fa', '#bbc9d9', '#a7d1f0', '#4a627c'],
    ['松林暗绿', '#172c24', '#294136', '#f4ecda', '#c5ccb8', '#e4ba77', '#526956'],
    ['酒红剧场', '#321822', '#4a2534', '#fff0ec', '#ddb9c2', '#f5ac92', '#774b5b'],
    ['极简炭黑', '#1d1e20', '#303236', '#f3f4f5', '#bfc4cb', '#d5e2eb', '#53565d'],
  ] },
]

function asHex(value: string, fallback: string) {
  if (/^#[\da-f]{6}$/i.test(value)) return value.toLowerCase()
  if (!CSS.supports('color', value)) return fallback
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return fallback
  context.fillStyle = value
  context.fillRect(0, 0, 1, 1)
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data
  return alpha ? '#' + [red, green, blue].map(channel => channel.toString(16).padStart(2, '0')).join('') : fallback
}

function ColorField({ label, value, preview, save }: {
  label: string
  value: string
  preview: (value: string) => void
  save: (value: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  // The native change event commits the picker after its live input events.
  useEffect(() => {
    const element = input.current!
    const commit = () => save(element.value)
    element.addEventListener('change', commit)
    return () => element.removeEventListener('change', commit)
  }, [save])

  return <label className="theme-color">
    <input ref={input} type="color" aria-label={label} value={value} onInput={event => preview(event.currentTarget.value)} />
    <span>{label}</span><output>{value.toUpperCase()}</output>
  </label>
}

interface Props {
  values: ThemeVars
  disabled: boolean
  onPreview: (values: ThemeVars | null) => void
  onChange: (values: ThemeVars) => void
}

export function Appearance({ values, disabled, onPreview, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const panelId = useId()

  function close() {
    setOpen(false)
    onPreview(null)
  }

  useDismissPopover(open, container, close)

  function save(patch: ThemeVars) {
    onChange(patch)
    onPreview(null)
  }

  const colors = colorFields.map(({ key }) => {
    const value = values[key] ?? (key === '--bg-surface' ? values['--bg-secondary'] : undefined)
    return asHex(value ?? defaultColorVars[key], defaultColorVars[key])
  })

  return <div className="appearance-control" ref={container}>
    <button type="button" className="button header-button" disabled={disabled} aria-expanded={open} aria-controls={open ? panelId : undefined}
      onClick={() => open ? close() : setOpen(true)}><Palette size={17} />外观</button>
    {open && <section id={panelId} className="studio-popover appearance-popover" aria-label="外观">
      <header><h3>外观</h3><button type="button" className="icon-button" aria-label="关闭外观" onClick={close}><X size={17} /></button></header>
      <fieldset disabled={disabled}>
        <legend>常用中英文字体</legend>
        <div className="theme-fonts">
          {([['--font-serif', '标题字体'], ['--font-sans', '正文字体']] as const).map(([key, label]) => {
            const value = values[key] || defaultFontVars[key]
            return <label key={key}>{label}
              <select value={value} style={{ fontFamily: value }} onChange={event => save({ [key]: event.currentTarget.value })}>
                {!Object.values(studioFonts).some(font => font.family === value) && <option value={value}>当前字体</option>}
                {Object.values(studioFonts).map(({ label, family }) => <option key={family} value={family} style={{ fontFamily: family }}>{label}</option>)}
              </select>
              <span className="theme-font-preview" style={{ fontFamily: value }} aria-hidden="true">风格预览 Aa</span>
            </label>
          })}
        </div>
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>背景配色组合</legend>
        {paletteGroups.map(group => <div key={group.name}>
          <h4>{group.name}</h4>
          <div className="theme-palettes">
            {group.palettes.map(([name, ...values]) => {
              const swatches = values.slice(0, colorFields.length)
              return <button key={name} type="button" className="theme-palette"
                aria-pressed={colors.every((color, index) => color === swatches[index])}
                onClick={() => save({
                  ...Object.fromEntries(colorFields.map(({ key }, index) => [key, swatches[index]])),
                  '--border': values[colorFields.length],
                })}>
                <span className="theme-swatches" aria-hidden="true">{swatches.map((swatch, index) => <span key={index} style={{ background: swatch }} />)}</span>
                {name}
              </button>
            })}
          </div>
        </div>)}
        <h4>自定义调色</h4>
        <div className="theme-colors">
          {colorFields.map(({ key, label }, index) => <ColorField key={key} label={label} value={colors[index]}
            preview={value => onPreview(values['--bg-secondary'] !== undefined && key === '--bg-surface'
              ? { [key]: value, '--bg-secondary': value } : { [key]: value })}
            save={value => save({ [key]: value })} />)}
        </div>
      </fieldset>
    </section>}
  </div>
}
