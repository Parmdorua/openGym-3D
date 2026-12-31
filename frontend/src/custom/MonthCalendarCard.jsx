import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { t, tn, getLang } from '../lib/i18n.js'
import { todayISO, weekStartOf, weekOrder, weekDayOffset, MONTHS_LONG, DAYS, fmtDur, fmtVol } from '../lib/format.ts'
import { workoutDay, sessionVolume, effectiveRoutineIds } from '../lib/history.ts'
import { pinState } from '../lib/queue.ts'
import { dayNoteOf, dayNoteLine } from '../lib/day-notes.js'
import { loadOfWorkouts } from '../lib/muscles.ts'
import { workoutDetailSheet, calendarSheet, dayOverrideSheet } from '../sheets.jsx'
import Icon from '../components/Icon.jsx'
import './month-calendar.css'

/* 训练部位的单字标签：把官方 18 块肌肉并成 8 个常用部位（中文单字），
   英文界面回退到短名。同一部位的多块肌肉（如 biceps + triceps）合并计负荷。 */
const PART = {
  chest: { zh: '胸', en: 'Chest' },
  trapezius: { zh: '背', en: 'Back' },
  'upper-back': { zh: '背', en: 'Back' },
  'lower-back': { zh: '背', en: 'Back' },
  serratus: { zh: '背', en: 'Back' },
  abs: { zh: '腹', en: 'Core' },
  obliques: { zh: '腹', en: 'Core' },
  deltoids: { zh: '肩', en: 'Delt' },
  biceps: { zh: '臂', en: 'Arm' },
  triceps: { zh: '臂', en: 'Arm' },
  forearm: { zh: '臂', en: 'Arm' },
  gluteal: { zh: '臀', en: 'Glute' },
  quadriceps: { zh: '腿', en: 'Leg' },
  hamstring: { zh: '腿', en: 'Leg' },
  adductors: { zh: '腿', en: 'Leg' },
  'hip-flexors': { zh: '腿', en: 'Leg' },
  calves: { zh: '腿', en: 'Leg' },
  tibialis: { zh: '腿', en: 'Leg' },
}
const MAX_TAGS = 3
const EN_OF = {}
Object.values(PART).forEach(p => { EN_OF[p.zh] = p.en })
const PARTS = Object.keys(EN_OF)
// 7 个部位各自的识别色（与 month-calendar.css 的 .mc-p-* 对应）：标签按部位着色，不再按名次固定红/橙/黄
const PART_LIST = [
  { id: 'chest', zh: '胸', en: 'Chest' },
  { id: 'back', zh: '背', en: 'Back' },
  { id: 'core', zh: '腹', en: 'Core' },
  { id: 'delt', zh: '肩', en: 'Delt' },
  { id: 'arm', zh: '臂', en: 'Arm' },
  { id: 'glute', zh: '臀', en: 'Glute' },
  { id: 'leg', zh: '腿', en: 'Leg' },
]
const ID_OF = Object.fromEntries(PART_LIST.map(p => [p.zh, p.id]))

const isZh = () => String(getLang() || '').toLowerCase().startsWith('zh')

// 当天训练时长的紧凑写法：45m / 1h05 / 2h
function fmtShort(ms) {
  const m = Math.round(ms / 60000)
  if (!m) return ''
  if (m < 60) return m + 'm'
  const h = Math.floor(m / 60), r = m % 60
  return r ? h + 'h' + String(r).padStart(2, '0') : h + 'h'
}

// 某一天训练负荷最高的几个部位，按有效组数排序
function topParts(load) {
  const sums = {}
  for (const slug in load) {
    const p = PART[slug]
    if (!p) continue
    sums[p.zh] = (sums[p.zh] || 0) + load[slug]
  }
  return PARTS.filter(zh => sums[zh])
    .sort((a, b) => sums[b] - sums[a])
    .slice(0, MAX_TAGS)
    .map(zh => ({ id: ID_OF[zh], label: isZh() ? zh : EN_OF[zh] }))
}

/* 统计页的月视图卡片：版式照搬首页「连续 N 周」弹出的官方月历，
   额外在训练日显示当天练得最多的部位标签。点击行为与官方月历一致。 */
export default function MonthCalendarCard() {
  const S = useStore(s => s.S)
  const [cur, setCur] = useState(() => { const d = new Date(); d.setDate(1); return d })
  const y = cur.getFullYear(), mo = cur.getMonth()

  // 每天一条聚合记录：各肌肉的有效组数 + 训练次数
  const byDay = useMemo(() => {
    const map = {}
    ;(S.workouts || []).forEach(w => {
      const day = workoutDay(w)
      if (!day) return
      const rec = map[day] || (map[day] = { loads: {}, n: 0, ms: 0 })
      const load = loadOfWorkouts([w])
      for (const slug in load) rec.loads[slug] = (rec.loads[slug] || 0) + load[slug]
      rec.ms += Math.max(0, (w.end || w.start) - w.start)
      rec.n++
    })
    return map
  }, [S.workouts])

  const weekStart = weekStartOf(S)
  const startOffset = weekDayOffset(new Date(y, mo, 1).getDay(), weekStart)
  const daysIn = new Date(y, mo + 1, 0).getDate()
  const monthKey = y + '-' + String(mo + 1).padStart(2, '0')
  const monthWs = (S.workouts || []).filter(w => (workoutDay(w) || '').startsWith(monthKey))
  const monthVol = monthWs.reduce((a, w) => a + sessionVolume(w, S), 0)
  const monthMs = monthWs.reduce((a, w) => a + Math.max(0, (w.end || w.start) - w.start), 0)

  const cells = []
  for (let i = 0; i < startOffset; i++) cells.push(<div key={'b' + i} className="mc-d blank" />)
  for (let d = 1; d <= daysIn; d++) {
    const iso = monthKey + '-' + String(d).padStart(2, '0')
    const info = byDay[iso]
    const planned = effectiveRoutineIds(S, iso).length > 0
    const ovr = S.dayPlan?.[iso] !== undefined && pinState(S, S.dayPlan[iso]) !== 'done'
    const note = !info && dayNoteOf(S, iso)
    const dot = info ? 'done' : note ? 'noted' : ovr && planned ? 'ovr' : planned ? 'plan' : ''
    const tags = info ? topParts(info.loads) : []
    cells.push(
      <button key={d} className={'mc-d' + (iso === todayISO() ? ' today' : '')}
        title={note ? dayNoteLine(note, t) : undefined} onClick={() => {
          if (!info) { dayOverrideSheet(iso); return }
          if (info.n === 1) {
            const w = (S.workouts || []).find(x => workoutDay(x) === iso)
            if (w) workoutDetailSheet(w)
            return
          }
          calendarSheet(iso)
        }}>
        <span className={'mc-bar' + (dot ? ' ' + dot : '')}>{d}</span>
        <span className="mc-dur">{info ? fmtShort(info.ms) : ''}</span>
        {tags.length > 0 && <span className="mc-tags">{tags.map(tag => <span key={tag.id} className={'mc-tag mc-p-' + tag.id}>{tag.label}</span>)}</span>}
      </button>
    )
  }

  return (
    <div className="card mc-card">
      <div className="mc-head">
        <button className="iconbtn" onClick={() => setCur(new Date(y, mo - 1, 1))} aria-label={t('Previous month')}><Icon name="chevronLeft" /></button>
        <h2>{t(MONTHS_LONG[mo])} {y}</h2>
        <button className="iconbtn" onClick={() => setCur(new Date(y, mo + 1, 1))} aria-label={t('Next month')}><Icon name="chevronRight" /></button>
      </div>
      <div className="small muted" style={{ textAlign: 'center' }}>
        {monthWs.length ? `${tn('{0} workout', '{0} workouts', monthWs.length)} · ${fmtDur(monthMs)} · ${fmtVol(monthVol, S.unit)}` : t('No workouts this month')}
      </div>
      <div className="mc-grid">
        {weekOrder(weekStart).map(d => <div key={d} className="mc-h">{t(DAYS[d])}</div>)}
        {cells}
      </div>
      <div className="mc-legend">
        <span><i style={{ background: 'var(--acc)' }} />{t('Trained')}</span>
        <span><i style={{ background: 'var(--label-3)' }} />{t('Planned')}</span>
        <span><i style={{ background: 'var(--orange)' }} />{t('Rescheduled')}</span>
      </div>
      <div className="mc-partkey">
        {PART_LIST.map(p => <span key={p.id}><i className={'mc-p-' + p.id} />{isZh() ? p.zh : p.en}</span>)}
      </div>
      <div className="small dim mc-hint">{t('Tap a trained day for details · tap any other day to plan a session')}</div>
    </div>
  )
}
