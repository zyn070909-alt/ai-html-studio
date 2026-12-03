import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { projectAssetPath } from '../../shared/render.js'
import type { ProjectState } from '../../shared/types.js'
import { assetsPath, createProject, deleteProject } from './store.js'

const id = 'demo-gaobai-final'
const assets = [
  { id: 'photo-01', filename: '01.jpg', originalName: '天蓝与暮霞粉紫配色的上海黄浦江滨江跑者画报插画.jpg', width: 1100, height: 466, caption: '天蓝与暮霞粉紫配色的上海黄浦江滨江跑者画报插画' },
  { id: 'photo-02', filename: '02.jpg', originalName: '北邮队员奔跑在黄浦江岸.jpg', width: 682, height: 1024, caption: '12月29日上海 北邮中长跑队奔赴上海，出征“高百”总决赛。' },
  { id: 'photo-03', filename: '03.jpg', originalName: '分站赛出征.jpg', width: 1280, height: 1187, caption: '分站赛出征 安琦臻、刘祎棣、李常青、陈铭基、莫紫萱、李洪涛、张钧睿、邓家康、宋林睿、陈睿玲、马浩明等十二名队员。' },
  { id: 'photo-04', filename: '04.png', originalName: '备战.png', width: 800, height: 1200, caption: '备战 从分站赛到总决赛的四十余天里，每一次训练都在为十六公里的耐力蓄力。' },
  { id: 'photo-05', filename: '05.jpg', originalName: '天蓝江浪与粉紫跑道飘动接力绶带画报插画.jpg', width: 1100, height: 466, caption: '天蓝江浪与粉紫跑道飘动接力绶带画报插画' },
  { id: 'photo-06', filename: '06.jpg', originalName: '出征.jpg', width: 1000, height: 562, caption: '出征 中长跑队的合影' },
  { id: 'photo-07', filename: '07.jpg', originalName: '合影.jpg', width: 1280, height: 960, caption: '合影 在外滩喝蜜雪冰城 😊' },
  { id: 'photo-08', filename: '08.jpg', originalName: '交接.jpg', width: 1280, height: 1920, caption: '接力区交接' },
  { id: 'photo-09', filename: '09.jpg', originalName: '最后一组的冲刺.jpg', width: 1280, height: 1460, caption: '最后一组的冲刺 · 场边补给呐喊' },
  { id: 'photo-10', filename: '10.jpg', originalName: '北邮队员在滨江赛道奔跑.jpg', width: 1280, height: 853, caption: '北邮队员在滨江赛道奔跑。赛道 一抹亮黄队服在冬日江岸格外醒目，我们明年再见。' },
  { id: 'photo-11', filename: '11.jpg', originalName: '北邮队员沿江奔跑.jpg', width: 799, height: 1200, caption: '北邮队员沿江奔跑。赛道 一抹亮黄队服在冬日江岸格外醒目，我们明年再见。' },
  { id: 'photo-12', filename: '12.jpg', originalName: '北邮队员在赛道弯道.jpg', width: 799, height: 1200, caption: '北邮队员在赛道弯道。赛道 一抹亮黄队服在冬日江岸格外醒目，我们明年再见。' },
  { id: 'photo-13', filename: '13.jpg', originalName: '北邮队员在赛道后段.jpg', width: 799, height: 1200, caption: '北邮队员在赛道后段。赛道 一抹亮黄队服在冬日江岸格外醒目，我们明年再见。' },
  { id: 'photo-14', filename: '14.jpg', originalName: '北邮队员在2026高百总决赛主舞台前合影.jpg', width: 1000, height: 1333, caption: '7k和学姐的合影' },
  { id: 'photo-15', filename: '15.jpg', originalName: '冲线.jpg', width: 1280, height: 853, caption: '冲线 跑在一起，就是胜利。' },
  { id: 'photo-16', filename: '16.jpg', originalName: '全家福.jpg', width: 1000, height: 749, caption: '全家福 热热闹闹的一大家子。' },
  { id: 'photo-17', filename: '17.jpg', originalName: '最后冲线.jpg', width: 1280, height: 853, caption: '最后冲线 这一季的奔跑暂告段落，而新的征途已在脚下铺开。' },
]

const serif = 'font-[family-name:var(--font-serif)]'
const sans = 'font-[family-name:var(--font-sans)]'
const paper = 'bg-[var(--bg-primary)]'
const sky = 'bg-[var(--bg-surface)]'
const ink = 'text-[var(--text-primary)]'
const muted = 'text-[var(--text-muted)]'
const accent = 'text-[var(--accent)]'
const border = 'border-[var(--border)]'
const gutter = 'px-5 min-[480px]:px-11'
const articlePadding = `${gutter} py-9 min-[480px]:py-12`

// Blend the article's tints with the active theme so palette changes reach the chapter backgrounds.
const blush = 'bg-[color-mix(in_srgb,var(--bg-primary)_62%,var(--pink-soft))]'
const lilac = 'bg-[color-mix(in_srgb,var(--bg-surface)_66%,var(--lilac-soft))]'
const twilight = 'bg-[color-mix(in_srgb,var(--text-primary)_70%,var(--iris))]'
const onTwilight = 'text-[var(--bg-primary)]'

function photo(index: number, alt: string, classes = 'block h-auto w-full') {
  const { filename, width, height } = assets[index - 1]
  return `<img class="${classes}" src="${projectAssetPath(id, filename)}" width="${width}" height="${height}" alt="${alt}">`
}

function caption(label: string, detail = '', tone = sky) {
  return `<figcaption class="mt-3 flex items-start gap-3 text-[13px] leading-relaxed ${sans} ${muted}">
    <span class="shrink-0 border ${border} ${tone} px-2 py-0.5 text-[11px] font-semibold tracking-wider ${ink}">${label}</span>
    ${detail ? `<span>${detail}</span>` : ''}
  </figcaption>`
}

function framedPhoto(index: number, alt: string, label: string, detail = '', tone = sky, imageClasses?: string) {
  return `<figure class="border ${border} ${paper} p-2.5 min-[480px]:p-3">
    ${photo(index, alt, imageClasses)}
    ${caption(label, detail, tone)}
  </figure>`
}

function heading(kicker: string, title: string, number?: string) {
  return `<header class="mb-5 border-b ${border} pb-4">
    <div class="mb-2 flex items-center gap-3 text-[12px] font-semibold tracking-[0.16em] ${accent}">
      ${number ? `<span class="${serif} text-lg tabular-nums">${number}</span><span aria-hidden="true" class="w-6 border-t ${border}"></span>` : ''}
      <span>${kicker}</span>
    </div>
    <h2 class="${serif} text-[25px] font-bold leading-snug min-[480px]:text-[34px]">${title}</h2>
  </header>`
}

function paragraphs(content: string) {
  return `<div class="space-y-3 text-[16px] leading-[1.95] min-[480px]:text-[18px]">${content}</div>`
}

function section(blockId: string, title: string, classes: string, content: string) {
  return {
    id: blockId,
    title,
    html: `<section data-block-id="${blockId}" class="${sans} ${ink} ${classes}">${content}
</section>`,
  }
}

const blocks = [
  section('cover', '封面', `${paper} pb-7`, `
  <div aria-hidden="true" class="grid h-1.5 grid-cols-3">
    <div class="bg-[var(--border)]"></div><div class="bg-[var(--accent)]"></div><div class="bg-[color-mix(in_srgb,var(--accent)_35%,var(--iris))]"></div>
  </div>
  <div class="${gutter} flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b ${border} bg-linear-to-r from-[var(--bg-surface)] to-[var(--bg-primary)] py-3 text-[12px] tracking-[0.12em] ${muted}">
    <p class="flex items-center gap-3 ${serif} font-bold ${ink}"><span aria-hidden="true" class="size-2 rotate-45 bg-[var(--accent)]"></span>上海 · 黄浦江岸</p>
    <p>二〇二六年十一月二十九日</p>
  </div>
  ${photo(1, '天蓝与暮霞粉紫配色的上海黄浦江滨江跑者画报插画')}
  <div class="relative -mt-5 ${gutter} min-[480px]:-mt-9">
    <header class="border ${border} ${paper} p-5 shadow-[6px_6px_0_var(--border)] min-[480px]:p-8">
      <div class="mb-4 flex items-center gap-4">
        <span class="${blush} px-2.5 py-1 text-[12px] font-semibold tracking-[0.14em] ${ink}">二〇二六 高百全国总决赛</span>
        <span aria-hidden="true" class="flex-1 border-t border-[var(--accent)]"></span>
      </div>
      <h1 class="${serif} text-[clamp(24px,5.8vw,44px)] leading-[1.36] font-black tracking-[0.035em]">从西土城路到黄浦江岸：<br>一百六十公里的接力</h1>
      <div class="mt-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t ${border} pt-3 text-[13px] ${muted}">
        <strong class="${serif} text-base ${ink}">北京邮电大学“传邮万里”战队</strong>
        <span>上海 · 决赛纪实</span>
      </div>
    </header>
  </div>`),

  section('departure', '出征照', `${gutter} bg-linear-to-b from-[var(--bg-primary)] to-[var(--bg-surface)] pt-3 pb-8`, `
  <figure class="mx-auto max-w-[552px]">
    <div class="border ${border} ${paper} p-2 shadow-[8px_8px_0_var(--border)]">
      ${photo(2, '北邮队员 B11-03 在黄浦江滨江赛道奔跑', 'block aspect-[3/4] h-auto w-full object-cover object-[center_20%]')}
    </div>
    ${caption('12月29日上海', '北邮中长跑队奔赴上海，出征“高百”总决赛。')}
  </figure>`),

  section('milestones', '核心赛程数字', `${gutter} ${twilight} border-t-2 border-[var(--accent)] py-6 min-[480px]:py-8`, `
  <dl aria-label="核心赛程数字" class="grid grid-cols-2 gap-3 min-[480px]:grid-cols-4 ${onTwilight}">
    ${[['160', '公里总征程'], ['80+', '全国高校劲旅'], ['第6名', '北京分站晋级'], ['第27名', '全国总决赛']].map(([value, label]) => `
    <div class="flex flex-col-reverse gap-1 border border-[var(--bg-primary)]/25 px-2 py-3 text-center min-[480px]:py-4">
      <dt class="text-[12px] tracking-[0.08em]">${label}</dt>
      <dd class="${serif} text-[26px] leading-none font-bold tabular-nums min-[480px]:text-[32px]">${value}</dd>
    </div>`).join('')}
  </dl>`),

  section('lead', '序章 · 浦江集结', `${articlePadding} ${blush}`, `
  <div class="${serif} border-l-2 border-[var(--accent)] pl-4 min-[480px]:pl-6">
    ${paragraphs(`
    <p>十一月末的黄浦江畔，江风已带了几分初冬的清冽。来自全国八十余所高校的跑者集结于此，以十人接力、每人十英里的形式，共同丈量一百六十公里的漫长征途——这便是高校百英里接力赛全国总决赛。</p>
    <p>北京邮电大学“传邮万里”战队十棒并肩、一棒不落，最终以第27名顺利完赛。</p>
    <p>相较于一年前的第17名，这一程既留下了全队咬牙顶住的足迹，也把前方的坐标映照得愈发清晰。</p>
    `)}
  </div>`),

  section('beijing-qualifier', '第一章 · 北京主场', `${paper} ${articlePadding}`, `
  ${heading('十月十七日 · 北京主场', '秋风起于西土城路', '01')}
  ${paragraphs(`
    <p>故事的起点，留在十月十七日的北京邮电大学校园。主场作战从来不意味着轻松——华北赛区强手环伺，名次咬得极紧，往往几秒钟的呼吸起伏，便能改写整支队伍的位次。</p>
    <p>雨幕倾盆而下，十二名队员在熟悉的红色塑胶跑道上轮番登场。</p>
    <p>最终，北邮战队跑出分站赛第6名，凭借宝贵的“小q”晋级名额，从群雄环伺中拿到了通往上海总决赛的入场券。</p>
  `)}
  <div class="mt-6 grid items-start gap-4 min-[480px]:grid-cols-[3fr_2fr]">
    ${framedPhoto(3, '十月北邮主场分站赛', '分站赛出征', '安琦臻、刘祎棣、李常青、陈铭基、莫紫萱、李洪涛、张钧睿、邓家康、宋林睿、陈睿玲、马浩明等十二名队员。')}
    ${framedPhoto(4, '秋日奥森合练与备战', '备战', '从分站赛到总决赛的四十余天里，每一次训练都在为十六公里的耐力蓄力。', blush)}
  </div>`),

  section('track-interlude', '画报插页 · 十棒接力', `${sky} border-y ${border}`, `
  <figure>
    ${photo(5, '天蓝江浪与粉紫跑道飘动接力绶带画报插画')}
    <figcaption class="${gutter} ${serif} flex flex-wrap justify-between gap-2 bg-linear-to-r from-[var(--bg-surface)] to-[var(--bg-primary)] py-3 text-sm font-bold tracking-wider">
      <span>一百六十公里 · 十棒接力</span><span>传邮万里</span>
    </figcaption>
  </figure>`),

  section('relay-format', '第二章 · 十棒接力', `${sky} ${articlePadding}`, `
  ${heading('赛制 · 十棒接力', '十个人的一百六十公里', '02')}
  ${paragraphs(`
    <p>高百的规则朴素而严苛：<strong class="font-bold">十名队员，每人十英里（约十六公里）</strong>，首尾相衔跑完约一百六十公里，以十棒累计总用时定胜负。</p>
    <p>十六公里绝非短途冲刺。当赛程推至后半段，迎面的江风、骤升的日照、乳酸的堆积，以及前方渐次掉速的背影，会一并考验跑者的意志。</p>
    <p>正因如此，高百比拼的从不只是单兵的绝对速度，更是十个人能否在各自那一棒上稳如磐石、绝不掉链。这支队伍里，既有朝夕在操场并肩的在校生，也有毕业多年仍心系母校的校友；十棒如何排兵布阵、谁来承接哪一段江风，早在发枪前便已反复推演妥当。</p>
  `)}
  <div class="mt-6 grid items-start gap-4 min-[480px]:grid-cols-2">
    ${framedPhoto(6, '北京邮电大学代表队在高百接力赛红色龙门架下展开校旗与长跑协会旗帜合影', '出征', '中长跑队的合影', blush)}
    ${framedPhoto(7, '检录热身与赛前准备', '合影', '在外滩喝蜜雪冰城 😊')}
  </div>`),

  section('team-roster', '总决赛出征名录', `${articlePadding} ${lilac}`, `
  <div class="border ${border} ${paper}">
    <header class="flex flex-wrap items-baseline justify-between gap-2 ${twilight} px-4 py-4 min-[480px]:px-6 ${onTwilight}">
      <h2 class="${serif} text-2xl font-bold">总决赛出征名录</h2>
      <span class="text-xs tracking-widest">二〇二六 · 上海</span>
    </header>
    <dl class="px-4 min-[480px]:px-6">
      ${[
        ['领队与教练', '领队：朱开明（体育部主任）、于盈<br>教练：陈明辉'],
        ['在校生队员（九人）', '李常青、陈铭基、刘祎棣、陈睿玲、宋林睿、张钧睿、李洪涛、安琦臻、莫紫萱'],
        ['校友队员（三人）', '刘阳、胡海洋、陈炼'],
      ].map(([role, names]) => `
      <div class="grid gap-1 border-b ${border} py-4 text-[15px] leading-relaxed last:border-b-0 min-[480px]:grid-cols-[10em_1fr] min-[480px]:gap-4">
        <dt class="font-semibold ${muted}">${role}</dt><dd>${names}</dd>
      </div>`).join('')}
    </dl>
  </div>`),

  section('race-day', '第三章 · 比赛日', `${paper} ${articlePadding}`, `
  ${heading('比赛日 · 四组接力', '浦江两岸之间，决赛见真章', '03')}
  ${paragraphs(`
    <p>发令枪响，第一集团迅速抬高配速。北邮按照赛前部署分成四个梯次推进：A、B、C 三组各担三棒.</p>
    <p>最后一棒交给安琦臻。此前九名队员已经跑完一百四十余公里，剩下的十六公里由他收尾。接棒之后，他按照既定配速推进，全队最终以第27名撞线。</p>
  `)}
  <ul aria-label="四组接力阵容" class="my-6 space-y-2.5">
    ${[
      ['A', '开局', '约48公里', '李常青、陈铭基、宋林睿', sky],
      ['B', '中段', '约48公里', '刘阳、胡海洋、刘祎棣', lilac],
      ['C', '后程', '约48公里', '陈睿玲、陈炼、张钧睿', blush],
      ['G', '收线', '约16公里', '安琦臻', twilight],
    ].map(([group, stage, distance, names, tone]) => `
    <li class="grid grid-cols-[58px_1fr] border ${border}">
      <div class="flex flex-col items-center justify-center gap-0.5 ${tone} ${group === 'G' ? onTwilight : ink} py-2.5">
        <span class="${serif} text-2xl font-bold leading-none">${group}</span><span class="text-[11px] tracking-wider">${stage}</span>
      </div>
      <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-3">
        <strong class="${serif} text-base">${names}</strong><span class="text-xs ${muted}">${distance}</span>
      </div>
    </li>`).join('')}
  </ul>
  <div class="grid grid-cols-2 items-start gap-3 min-[480px]:gap-4">
    ${framedPhoto(8, '接力区交接', '交接', '', blush, 'block aspect-[4/5] h-auto w-full object-cover')}
    ${framedPhoto(9, '场边补给呐喊', '最后一组的冲刺', '', sky, 'block aspect-[4/5] h-auto w-full object-cover')}
  </div>`),

  section('course-gallery', '照片墙 · 浦江赛道', `${sky} ${articlePadding}`, `
  ${heading('大家的照片', '浦江赛道上的奔跑')}
  <figure>
    <div class="grid grid-cols-3 gap-2.5 min-[480px]:gap-3.5">
      ${photo(10, '北邮队员在滨江赛道奔跑', 'col-span-3 block h-auto w-full border-4 border-[var(--bg-primary)]')}
      ${photo(11, '北邮队员沿江奔跑', 'block aspect-[2/3] h-auto w-full border-4 border-[var(--bg-primary)] object-cover')}
      ${photo(12, '北邮队员在赛道弯道', 'block aspect-[2/3] h-auto w-full border-4 border-[var(--bg-primary)] object-cover')}
      ${photo(13, '北邮队员在赛道后段', 'block aspect-[2/3] h-auto w-full border-4 border-[var(--bg-primary)] object-cover')}
    </div>
    ${caption('赛道', '一抹亮黄队服在冬日江岸格外醒目，我们明年再见。')}
  </figure>`),

  section('riverside-portrait', '滨江合影', `${articlePadding} ${blush} bg-linear-to-r from-[var(--bg-surface)] from-35% to-transparent to-35%`, `
  <figure class="mx-auto grid max-w-[548px] grid-cols-[auto_1fr] items-start gap-3 min-[480px]:gap-5">
    <span class="${serif} ${paper} border ${border} px-2 py-3 text-sm font-bold tracking-[0.22em] [writing-mode:vertical-rl]">上海 · 滨江</span>
    <div class="border ${border} ${paper} p-2.5 shadow-[6px_6px_0_var(--border)]">
      ${photo(14, '北邮队员在2026高百总决赛主舞台前合影')}
      <figcaption class="pt-3 pb-1 text-right text-[13px] ${muted}">7k和学姐的合影</figcaption>
    </div>
  </figure>`),

  section('looking-ahead', '第四章 · 沉淀与新程', `${lilac} ${articlePadding}`, `
  <div class="mb-7">${framedPhoto(15, '压轴冲线与终点相拥', '冲线', '跑在一起，就是胜利。', blush)}</div>
  ${heading('沉淀 · 新程', '正视差距，再接再厉', '04')}
  ${paragraphs(`
    <p>从去年的第17名到今年的第27名，十个位次的落差横亘在成绩单上，既无需粉饰，也无从回避。</p>
    <p>这一届总决赛的整体竞技水准显著抬升，各校劲旅都在以惊人的幅度向前迈进。而中长跑最迷人也最冷峻的地方，恰恰在于它的诚实——每一公里攒下的有氧根基、每一趟间歇咬牙顶住的配速，都会在发枪后如数兑现。</p>
    <p>正视差距，从来不是一句轻飘飘的感叹，而是把这份清醒拆解进即将开启的冬训课表里，一公里一公里地重新夯实。</p>
  `)}
  <blockquote class="my-7 border-y ${border} ${paper} px-4 py-6 text-center ${serif} text-[20px] leading-loose font-bold min-[480px]:text-[24px]">
    <div aria-hidden="true" class="mb-2 flex items-center justify-center gap-3">
      <span class="w-7 border-t ${border}"></span><span class="size-2 rotate-45 bg-[var(--accent)]"></span><span class="w-7 border-t ${border}"></span>
    </div>
    <p>今年落在身后的十个名次，<br>要在下一个冬天的风里一寸寸追回来。</p>
  </blockquote>
  <div class="grid items-start gap-4 min-[480px]:grid-cols-2">
    ${framedPhoto(16, '北邮中长跑队全体成员及领队教练在上海310地标墙前合影', '全家福', '热热闹闹的一大家子。', lilac)}
    ${framedPhoto(17, '完赛奖牌与滨江暮色', '最后冲线', '这一季的奔跑暂告段落，而新的征途已在脚下铺开。')}
  </div>`),

  section('closing', '尾声 · 致谢', paper, `
  <div class="${articlePadding}">
    <div class="${serif} border-l-2 border-[var(--accent)] pl-4 min-[480px]:pl-6">
      <h2 class="mb-3 text-xl font-bold tracking-[0.18em] ${accent}">致谢</h2>
      ${paragraphs(`
    <p>感谢学校体育部的全力支持与细致保障，感谢陈明辉教练一年来在晨昏寒暑间对每一次训练的悉心指导；感谢十位在浦江边全力跑完十六公里的上场队员，也感谢在场边递水报时、呐喊到声音沙哑的每一位队友与校友。</p>
    <p>脚步不停，山海可越。我们明年再见。</p>
      `)}
    </div>
  </div>
  <footer class="${gutter} ${twilight} ${onTwilight} flex flex-wrap items-center justify-between gap-4 border-t-2 border-[var(--accent)] py-6 min-[480px]:py-8">
    <div class="space-y-1 text-[13px] leading-relaxed">
      <p class="font-semibold">编辑: 🐰<br>审核：跑协宣传组</p>
      <p>2026年11月29日 · 高百全国总决赛</p>
    </div>
    <span class="${serif} border border-[var(--bg-primary)]/50 px-3 py-2 text-base font-bold tracking-[0.16em]">传邮万里</span>
  </footer>`),
]

export function makeDemo(repositoryRoot: string) {
  const now = new Date().toISOString()
  const state: ProjectState = {
    project: {
      id, title: '从燕园北门到黄浦江岸 · 北邮高百总决赛纪实', canvasWidth: 750,
      themeVars: {
        '--bg-primary': '#FAFCFF',
        '--bg-surface': '#EBF2FA',
        '--text-primary': '#242138',
        '--text-muted': '#6B6882',
        '--accent': '#C45B82',
        '--border': '#CBD9E9',
        '--pink-soft': '#FBF0F5',
        '--lilac-soft': '#F2EEF9',
        '--iris': '#5E4B94',
      },
      blockOrder: blocks.map(block => block.id),
      blockTitles: Object.fromEntries(blocks.map(block => [block.id, block.title])),
      sliceLines: [], createdAt: now, updatedAt: now,
      assets,
    },
    blocks: Object.fromEntries(blocks.map(block => [block.id, block.html])),
  }
  createProject(state)
  try {
    for (const asset of assets) {
      copyFileSync(join(repositoryRoot, 'server', 'demo', 'assets', asset.filename), join(assetsPath(id), asset.filename))
    }
  } catch (error) {
    deleteProject(id)
    throw error
  }
}
