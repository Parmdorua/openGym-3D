#!/usr/bin/env node
// Keep frontend/public/exercise-3d in step with exercise-3d-map.json.
//
// The full TalktoFit 3D library (~300 MB, 684 exercises, both figures) lives outside the repo.
// The web app only ships the exercises that are actually mapped, so this script copies the
// clips/rigs/equipment those need (and removes stale ones) plus refreshes the two metadata
// indexes the player reads.
//
// Usage:
//   node scripts/trim-3d.mjs
//   node scripts/trim-3d.mjs --src "D:/workbuddy_space/2026-12-31-11-22-06/.tmp-3d/data"
//   node scripts/trim-3d.mjs --dry-run
//
// Options:
//   --map <file>      mapping file      (default frontend/src/custom/exercise-3d-map.json)
//   --src <dir>       full 3D data dir  (default: $OG3D_DATA or <repo>/../.tmp-3d/data)
//   --out <dir>       shipped 3D dir    (default frontend/public/exercise-3d)
//   --catalog <file>  mini catalogue    (default frontend/src/custom/3d-catalog.json)
//   --no-prune        keep files that are no longer mapped instead of deleting them
//   --dry-run         report what would change, touch nothing
//
// Both map shapes are accepted: { id, by } objects (current) and plain slug strings (older).

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoSelf = path.dirname(fileURLToPath(import.meta.url))
const repo = path.dirname(repoSelf)

const argv = process.argv.slice(2)
const flag = name => argv.includes(name)
const opt = (name, def) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
}

const mapFile = path.resolve(opt('--map', path.join(repo, 'frontend/src/custom/exercise-3d-map.json')))
const outDir = path.resolve(opt('--out', path.join(repo, 'frontend/public/exercise-3d')))
const miniCatalogFile = path.resolve(opt('--catalog', path.join(repo, 'frontend/src/custom/3d-catalog.json')))
const srcCandidates = [
  opt('--src', ''),
  process.env.OG3D_DATA || '',
  path.join(repo, '..', '.tmp-3d', 'data'),
  path.join(repo, '.tmp-3d', 'data'),
].filter(Boolean)
const srcDir = srcCandidates.map(p => path.resolve(p)).find(p => fs.existsSync(path.join(p, 'clips')))
if (!srcDir) {
  console.error('找不到完整的 3D 源数据目录（需要包含 clips/）。请用 --src 指定，或设置环境变量 OG3D_DATA。')
  console.error('尝试过：\n  ' + srcCandidates.join('\n  '))
  process.exit(1)
}
const dryRun = flag('--dry-run')
const prune = !flag('--no-prune')

const die = msg => { console.error('✗ ' + msg); process.exit(1) }
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const fmtMB = bytes => (bytes / 1024 / 1024).toFixed(1) + ' MB'

const map = readJson(mapFile)
const slugs = [...new Set(Object.values(map).map(v => (typeof v === 'string' ? v : v && v.id)).filter(Boolean))].sort()
if (!slugs.length) die('映射表里没有任何条目：' + mapFile)

const srcCatalog = readJson(path.join(srcDir, 'catalog.json'))
const catalogById = new Map(srcCatalog.map(c => [c.id, c]))
const unknown = slugs.filter(s => !catalogById.has(s))
if (unknown.length) die(`映射表里有 ${unknown.length} 个在 3D 目录中不存在的动作：${unknown.slice(0, 8).join(', ')}`)

// Clip header: 'TTF1' + uint32LE header size + JSON (padded with spaces / garbage inside the block).
function readClipHeader(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const size = Buffer.alloc(8)
    fs.readSync(fd, size, 0, 8, 0)
    const len = size.readUInt32LE(4)
    if (len <= 0 || len > 1 << 20) throw new Error('unexpected header length ' + len)
    const buf = Buffer.alloc(len)
    fs.readSync(fd, buf, 0, len, 8)
    const text = buf.toString('utf8')
    const end = text.lastIndexOf('}')
    return JSON.parse(text.slice(0, end + 1))
  } finally {
    fs.closeSync(fd)
  }
}

const wanted = {
  clips: new Set(),
  rigs: new Set(),
  equipment: new Set(),
}
const missingClips = []
const missingAssets = new Set()

for (const slug of slugs) {
  for (const sex of ['male', 'female']) {
    const name = `${slug}-${sex}.bin`
    const file = path.join(srcDir, 'clips', name)
    if (!fs.existsSync(file)) { missingClips.push(name); continue }
    wanted.clips.add(name)
    const h = readClipHeader(file)
    if (h.rig) wanted.rigs.add(h.rig)
    if (h.prop) wanted.equipment.add(h.prop)
    if (h.stationary) wanted.equipment.add(h.stationary)
    for (const p of h.pieces || []) if (Array.isArray(p) && p[0]) wanted.equipment.add(p[0])
    for (const r of h.rigid || []) if (r) wanted.equipment.add(r)
  }
}

// Expand asset names into the files that actually exist (.bin + .json sidecars).
const assetFiles = (sub, names) => {
  const files = new Set()
  for (const n of names) {
    for (const ext of ['.bin', '.json']) {
      if (fs.existsSync(path.join(srcDir, sub, n + ext))) files.add(n + ext)
      else if (ext === '.bin') missingAssets.add(`${sub}/${n}.bin`)
    }
  }
  return files
}
const wantFiles = {
  clips: wanted.clips,
  rigs: assetFiles('rigs', wanted.rigs),
  equipment: assetFiles('equipment', wanted.equipment),
}

// ---- copy ----
if (!dryRun) fs.mkdirSync(outDir, { recursive: true })
let copied = 0
let bytes = 0
for (const sub of ['clips', 'rigs', 'equipment']) {
  const dir = path.join(outDir, sub)
  if (!dryRun) fs.mkdirSync(dir, { recursive: true })
  for (const name of [...wantFiles[sub]].sort()) {
    const from = path.join(srcDir, sub, name)
    const to = path.join(dir, name)
    const srcSize = fs.statSync(from).size
    let same = false
    try { same = fs.statSync(to).size === srcSize } catch {}
    if (!same && !dryRun) fs.copyFileSync(from, to)
    copied++
    bytes += srcSize
  }
}

// ---- prune ----
let pruned = 0
if (prune) {
  for (const sub of ['clips', 'rigs', 'equipment']) {
    const dir = path.join(outDir, sub)
    if (!fs.existsSync(dir)) continue
    for (const entry of fs.readdirSync(dir)) {
      if (wantFiles[sub].has(entry)) continue
      if (!dryRun) fs.rmSync(path.join(dir, entry), { force: true })
      pruned++
    }
  }
}

// ---- indexes ----
const fullCatalog = path.join(srcDir, 'catalog.json')
const outCatalog = path.join(outDir, 'catalog.json')
if (!dryRun) fs.copyFileSync(fullCatalog, outCatalog)

const mini = {}
for (const slug of slugs) {
  const c = catalogById.get(slug)
  mini[slug] = { name: c.name, muscles: c.muscles || [], mistakes: c.mistakes || [], frames: c.frames, fps: c.fps }
}
if (!dryRun) fs.writeFileSync(miniCatalogFile, JSON.stringify(mini, null, 2) + '\n')

// ---- report ----
let totalBytes = 0
if (!dryRun) {
  for (const sub of ['clips', 'rigs', 'equipment']) {
    const dir = path.join(outDir, sub)
    if (!fs.existsSync(dir)) continue
    for (const entry of fs.readdirSync(dir)) totalBytes += fs.statSync(path.join(dir, entry)).size
  }
}

const rel = p => path.relative(repo, p).replace(/\\/g, '/')
console.log(`${dryRun ? '[dry-run] ' : ''}3D 数据同步完成`)
console.log(`  源数据    ${srcDir}`)
console.log(`  输出目录  ${rel(outDir)}`)
console.log(`  映射表    ${rel(mapFile)}（${Object.keys(map).length} 条 / ${slugs.length} 个 3D 动作）`)
console.log(`  已选文件  clips ${wantFiles.clips.size} · rigs ${wantFiles.rigs.size} · equipment ${wantFiles.equipment.size}（共 ${copied} 个，${fmtMB(bytes)}）`)
console.log(`  清理旧文件 ${pruned} 个`)
console.log(`  输出体积  ${fmtMB(totalBytes)}  ·  全量目录索引 ${srcCatalog.length} 条  ·  精简目录 ${rel(miniCatalogFile)}（${slugs.length} 条）`)
if (missingClips.length) console.log(`  ⚠ 源数据缺少 clips：${missingClips.slice(0, 6).join(', ')}${missingClips.length > 6 ? ' …' : ''}（共 ${missingClips.length} 个）`)
if (missingAssets.size) console.log(`  ⚠ 源数据缺少资源：${[...missingAssets].slice(0, 6).join(', ')}${missingAssets.size > 6 ? ' …' : ''}（共 ${missingAssets.size} 个）`)
