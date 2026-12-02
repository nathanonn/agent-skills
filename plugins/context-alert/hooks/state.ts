import type { EngineInterface } from 'claude-code'
import {
  CONFIG_FILES, emptyState, layerConfig, mergeConfig, staleSessionKeys, withAutoStart, type Asked, type Config, type ConfigSources, type FileInput,
  type SessionState,
} from './logic'

export const CONFIG_KEY = 'config'
export const sessionKey = (sid: string) => `session:${sid}`

/** The settings saved by `/context-alert set`, over the defaults. Files are not in it: this is what `set` and `reset` write. */
export async function loadStoreConfig($: EngineInterface): Promise<Config> {
  return mergeConfig(await $.store.get(CONFIG_KEY))
}

/** The settings files that exist, project first. A missing file or no project root is silent; an existing file that cannot be read is reported (m4). */
export async function readConfigFiles($: EngineInterface): Promise<FileInput[]> {
  let root: string
  try {
    root = await $.session.root()
  } catch {
    return []
  }
  root = typeof root === 'string' ? root.replace(/\/+$/, '') : ''
  if (!root) return [] // also "/": init refuses it, so the files are not read there either
  const out: FileInput[] = []
  for (const f of CONFIG_FILES) {
    const path = `${root}/${f.rel}`
    try {
      const text = await $.fs.read(path)
      if (typeof text === 'string') out.push({ layer: f.layer, path, text })
      else out.push({ layer: f.layer, path, text: '', error: 'not text' })
    } catch (err) {
      let exists = false
      try { exists = await $.fs.exists(path) } catch { /* treat as missing */ }
      if (exists) out.push({ layer: f.layer, path, text: '', error: err instanceof Error ? err.message : String(err) })
    }
  }
  return out
}

/** The effective settings (defaults → store → project file → local file) and where they came from. Never throws on a bad file. */
export async function loadEffective($: EngineInterface): Promise<{ config: Config; sources: ConfigSources }> {
  return layerConfig(await $.store.get(CONFIG_KEY), await readConfigFiles($))
}

/** What the rest of the mod reads: the effective settings. */
export async function loadConfig($: EngineInterface): Promise<Config> {
  return (await loadEffective($)).config
}

export async function loadSession($: EngineInterface, sid: string): Promise<SessionState> {
  const v = (await $.store.get(sessionKey(sid))) as Partial<SessionState> | undefined
  return v && Array.isArray(v.asked) ? (v as SessionState) : emptyState()
}

// Read-modify-write of one session entry, one at a time inside this process, so
// detached work (path observers, toasts, alerts) cannot overwrite each other.
let tail: Promise<unknown> = Promise.resolve()

/** Resolves once the session writes queued so far have landed. */
export const sessionWritesSettled = (): Promise<void> => tail.then(() => undefined, () => undefined)

/** `fn` returns the same object to leave the entry alone, or a new one to save. */
export function updateSession(
  $: EngineInterface,
  sid: string,
  fn: (s: SessionState) => SessionState,
): Promise<SessionState> {
  const run = tail.then(async () => {
    const before = await loadSession($, sid)
    const after = fn(before)
    if (after === before) return before
    const saved = { ...after, updatedAt: await $.clock.now() }
    await $.store.set(sessionKey(sid), saved)
    return saved
  })
  tail = run.catch(() => undefined)
  return run
}

/** Record that a tier was actually delivered (a dialog opened, or a suggestion shown). */
export function recordTier($: EngineInterface, sid: string, entry: Asked): Promise<SessionState> {
  return updateSession($, sid, (s) => ({ ...s, asked: [...s.asked, entry] }))
}

/** Roll a recorded tier back (the dialog was refused, not answered or dismissed). */
export function unrecordTier($: EngineInterface, sid: string, entry: Asked): Promise<SessionState> {
  return updateSession($, sid, (s) => {
    const i = s.asked.map((a) => a.at === entry.at && a.pct === entry.pct && a.tokens === entry.tokens).lastIndexOf(true)
    return i < 0 ? s : { ...s, asked: s.asked.filter((_, j) => j !== i) }
  })
}

/** Record the start of an auto cycle (it counts toward `maxCycles`). */
export function recordAutoStart($: EngineInterface, sid: string, now: number, cfg: Pick<Config, 'cycleWindow'>): Promise<SessionState> {
  return updateSession($, sid, (s) => withAutoStart(s, now, cfg))
}

/** `/context-alert pause` and `resume`. */
export function setPaused($: EngineInterface, sid: string, paused: boolean): Promise<SessionState> {
  return updateSession($, sid, (s) => {
    if (!!s.paused === paused) return s
    const { paused: _p, ...rest } = s
    return paused ? { ...rest, paused: true } : rest
  })
}

/** The loop breaker's hold on auto mode for this session. */
export function setAutoHeld($: EngineInterface, sid: string, held: boolean): Promise<SessionState> {
  return updateSession($, sid, (s) => {
    if (!!s.autoHeld === held) return s
    const { autoHeld: _h, ...rest } = s
    return held ? { ...rest, autoHeld: true } : rest
  })
}

export async function rememberHandoffPath($: EngineInterface, path: string): Promise<void> {
  const sid = await $.session.id()
  await updateSession($, sid, (s) => (s.handoff === path ? s : { ...s, handoff: path }))
}

export async function pruneSessions($: EngineInterface): Promise<number> {
  const keys = (await $.store.keys()).filter((k) => k.startsWith('session:'))
  const entries: Record<string, unknown> = {}
  for (const k of keys) entries[k] = await $.store.get(k)
  const stale = staleSessionKeys(entries, await $.clock.now())
  for (const k of stale) await $.store.delete(k)
  return stale.length
}
