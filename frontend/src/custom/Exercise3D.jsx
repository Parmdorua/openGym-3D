// Optional 3D exercise playback (TalktoFit, MIT), layered on top of OpenGym's built-in MP4/WebP
// media. Only exercises in exercise-3d-map.json use this component; every other exercise keeps
// the stock <video>/<img>, and any 3D load/WebGL failure falls back to that same stock media.
import { useEffect, useRef, useState } from 'react'
import map3d from './exercise-3d-map.json'
import catalog from './3d-catalog.json'
import { mistakeCN } from './exercise-3d-i18n.js'
import { appBase } from '../lib/app-base.js'
import { t } from '../lib/i18n.js'
import Icon from '../components/Icon.jsx'
import './exercise-3d.css'

// Map entries are { id, by } objects (by: 'ai' | 'manual'); plain string values are still accepted.
const mapId = v => (typeof v === 'string' ? v : (v && typeof v.id === 'string' ? v.id : null))
export const threeIdOf = ex => (ex && !ex.custom && mapId(map3d[ex.id])) || null

const dataBase = () => (import.meta.env.VITE_EX3D_BASE || appBase() + 'exercise-3d').replace(/\/$/, '')
const SPEEDS = [0.5, 1, 1.5]

export default function Exercise3D({ ex, threeId, body = 'male', fallback, compact, mini, minimizable, onToggleSize }) {
  const canvasRef = useRef(null)
  const wrapRef = useRef(null)
  const playerRef = useRef(null)
  const bootRef = useRef(null)      // import + create the player once per mount
  const seqRef = useRef(0)          // latest load wins
  const aliveRef = useRef(true)
  const visibleRef = useRef(true)
  const playingRef = useRef(true)
  const [status, setStatus] = useState('loading')
  const [failedKey, setFailedKey] = useState(null)
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [mistake, setMistake] = useState(null)
  const [wrong, setWrong] = useState(true)

  playingRef.current = playing
  const info = catalog[threeId]
  const mistakes = info?.mistakes || []
  const muscles = info?.muscles || []

  const key = threeId + '|' + body

  // The player (WebGL context, renderer, lights, controls, skin cache) lives for the whole mount;
  // switching exercise or body only reloads the clip on the same instance. `load()` aborts its
  // previous request and swaps the meshes once the new clip is ready, so nothing is torn down on
  // every switch. Only unmounting disposes it.
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      const p = playerRef.current
      playerRef.current = null
      bootRef.current = null
      p?.dispose()
    }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !threeId) return
    let cancelled = false
    const seq = ++seqRef.current
    setMistake(null)
    setWrong(true)
    // Keep the previous model on screen while the next one loads (no flash, no spinner);
    // only a first load or a retry after an error shows the loading state.
    setStatus(s => (s === 'ready' && playerRef.current ? s : 'loading'))
    ;(async () => {
      try {
        if (!bootRef.current) {
          bootRef.current = import('./three-player/index.js').then(({ ExercisePlayer }) => {
            if (!aliveRef.current || !canvasRef.current) return null
            // No `onMuscle`: the player's body-pick handler stays off, and all major muscles
            // loaded below stay highlighted. Only drag-to-rotate is kept on the canvas.
            const p = new ExercisePlayer(canvasRef.current, {
              data: dataBase(),
              accent: 0x03d173,
              // 30 fps is smooth enough for the clips and halves GPU work on phones; the
              // pixel ratio stays below native so the shaded area is smaller on high-DPI screens.
              maxFps: 30,
            })
            p.renderer.setPixelRatio(Math.min(1.5, globalThis.devicePixelRatio || 1))
            p.resize()
            p.speed = speed
            playerRef.current = p
            return p
          }).catch(err => { bootRef.current = null; throw err })
        }
        const player = await bootRef.current
        if (cancelled || seq !== seqRef.current || !player) return
        const ok = await player.load(threeId, body, muscles.map(m => m.share))
        if (cancelled || seq !== seqRef.current) return
        if (!ok) { setFailedKey(key); setStatus('error'); return }
        player.compare(null, true)
        if (!playingRef.current) player.pause()
        setStatus('ready')
      } catch (err) {
        if (!cancelled && seq === seqRef.current) { setFailedKey(key); setStatus('error') }
      }
    })()
    return () => { cancelled = true }
  }, [threeId, body])

  useEffect(() => { if (playerRef.current) playerRef.current.speed = speed }, [speed])
  useEffect(() => {
    const p = playerRef.current
    if (!p || status !== 'ready') return
    if (playing && visibleRef.current && !document.hidden) p.play(); else p.pause()
  }, [playing, status])

  // A phone in the pocket / app in the background must not keep the loop alive: browsers already
  // stop rAF for hidden tabs, but an embedded WebView can keep painting, so pause explicitly.
  useEffect(() => {
    const onVisibility = () => {
      const p = playerRef.current
      if (!p || status !== 'ready') return
      if (!document.hidden && playingRef.current && visibleRef.current) p.play(); else p.pause()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [status])
  useEffect(() => {
    const p = playerRef.current
    if (p && status === 'ready') p.compare(mistake, wrong)
  }, [mistake, wrong, status])

  // Only the visible canvas runs WebGL: a workout list can hold many 3D cards at once.
  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => {
      visibleRef.current = entry.isIntersecting
      const p = playerRef.current
      if (!p || status !== 'ready') return
      if (entry.isIntersecting && playingRef.current && !document.hidden) p.play(); else p.pause()
    }, { rootMargin: '80px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [status])

  // Fall back to the stock media only for the exercise that actually failed; another exercise
  // reuses the same mount and gets a fresh try.
  if (status === 'error' && failedKey === key) return fallback || null

  const pick = m => { setMistake(m); if (m) setWrong(true) }

  return (
    // data-swipe-ignore: OpenGym's SwipeCards leaves any drag starting here to OrbitControls,
    // so sideways rotation never turns the workout card.
    <div ref={wrapRef} data-swipe-ignore="" className={'ex3d' + (compact ? ' compact' : '') + (mini ? ' mini' : '')}>
      <canvas ref={canvasRef} className="ex3d-canvas" />
      {status === 'loading' && <div className="ex3d-loading">3D 加载中…</div>}
      {mistakes.length > 0 && (
        <div className="ex3d-top">
          <div className="ex3d-modes" role="group" aria-label="动作示范模式">
            <button className={'ex3d-mode' + (!mistake ? ' on' : '')} onClick={() => pick(null)}>标准动作</button>
            {mistakes.map(m => (
              <button key={m.id} className={'ex3d-mode' + (mistake?.id === m.id ? ' on' : '')}
                onClick={() => pick(m)}>{mistakeCN(m.label)}</button>
            ))}
          </div>
        </div>
      )}
      <div className="ex3d-bar">
        <div className="ex3d-left">
          {minimizable && (
            <button className="ex3d-btn ex3d-toggle" onClick={onToggleSize}>
              <Icon name={mini ? 'expand' : 'minimize'} />{mini ? t('Expand') : t('Minimize')}
            </button>
          )}
        </div>
        <div className="ex3d-right">
          <button className="ex3d-btn" onClick={() => setPlaying(v => !v)}>{playing ? '暂停' : '播放'}</button>
          <button className="ex3d-btn" onClick={() => setSpeed(s => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length])}>{speed}×</button>
          {mistake && (
            <button className={'ex3d-btn ' + (wrong ? 'bad' : 'good')} onClick={() => setWrong(v => !v)}>
              {wrong ? '错误姿势' : '正确姿势'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
