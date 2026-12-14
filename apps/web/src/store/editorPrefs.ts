import { create } from 'zustand'
import { local } from '@/lib/storage'

/**
 * Personal editor settings. Saved in this browser only (localStorage `cs.editor`), never sent to
 * the room: they change how the editor looks and behaves for you, not anyone else's screen.
 */

export const FONT_SIZE = { min: 10, max: 24 } as const
export const TAB_SIZES = [2, 4, 8] as const
export type TabSize = (typeof TAB_SIZES)[number]

export interface EditorSettings {
  /** null = the device's default (13 with a mouse, 14 on touch screens). */
  fontSize: number | null
  /** null = the device's default (off with a mouse, on for touch screens). */
  wordWrap: boolean | null
  minimap: boolean
  /** Suggestions pop up while typing. When off, Ctrl+Space still asks for them. */
  suggestions: boolean
  lineNumbers: boolean
  tabSize: TabSize
  /** Show spaces and tabs as dots and arrows. */
  whitespace: boolean
}

/** Settings with the device defaults filled in. */
export interface ResolvedEditorSettings extends Omit<EditorSettings, 'fontSize' | 'wordWrap'> {
  fontSize: number
  wordWrap: boolean
}

export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  fontSize: null,
  wordWrap: null,
  minimap: false,
  suggestions: true,
  lineNumbers: true,
  tabSize: 2,
  whitespace: false,
}

const STORAGE_KEY = 'editor'

export function deviceDefaults(touch: boolean): { fontSize: number; wordWrap: boolean } {
  return touch ? { fontSize: 14, wordWrap: true } : { fontSize: 13, wordWrap: false }
}

const isFontSize = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= FONT_SIZE.min && v <= FONT_SIZE.max
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
const isTabSize = (v: unknown): v is TabSize => TAB_SIZES.includes(v as TabSize)

/** Saved settings, keeping each valid field and using the default for the rest. */
export function parseEditorSettings(raw: string | null): EditorSettings {
  let data: unknown
  try {
    data = raw === null ? null : JSON.parse(raw)
  } catch {
    data = null
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return DEFAULT_EDITOR_SETTINGS
  }
  const d = data as Record<string, unknown>
  const def = DEFAULT_EDITOR_SETTINGS
  return {
    fontSize: isFontSize(d.fontSize) ? d.fontSize : def.fontSize,
    wordWrap: isBool(d.wordWrap) ? d.wordWrap : def.wordWrap,
    minimap: isBool(d.minimap) ? d.minimap : def.minimap,
    suggestions: isBool(d.suggestions) ? d.suggestions : def.suggestions,
    lineNumbers: isBool(d.lineNumbers) ? d.lineNumbers : def.lineNumbers,
    tabSize: isTabSize(d.tabSize) ? d.tabSize : def.tabSize,
    whitespace: isBool(d.whitespace) ? d.whitespace : def.whitespace,
  }
}

export function resolveEditorSettings(s: EditorSettings, touch: boolean): ResolvedEditorSettings {
  const dev = deviceDefaults(touch)
  return { ...s, fontSize: s.fontSize ?? dev.fontSize, wordWrap: s.wordWrap ?? dev.wordWrap }
}

export function isDefaultSettings(s: EditorSettings): boolean {
  return (Object.keys(DEFAULT_EDITOR_SETTINGS) as (keyof EditorSettings)[]).every(
    (k) => s[k] === DEFAULT_EDITOR_SETTINGS[k],
  )
}

interface EditorPrefsState {
  settings: EditorSettings
}

export const useEditorPrefs = create<EditorPrefsState>(() => ({
  settings: parseEditorSettings(local.get(STORAGE_KEY)),
}))

function save(settings: EditorSettings): void {
  if (isDefaultSettings(settings)) local.remove(STORAGE_KEY)
  else local.set(STORAGE_KEY, JSON.stringify(settings))
  useEditorPrefs.setState({ settings })
}

export function setEditorSetting<K extends keyof EditorSettings>(
  key: K,
  value: EditorSettings[K],
): void {
  save({ ...useEditorPrefs.getState().settings, [key]: value })
}

/** Font size one step bigger (+1) or smaller (-1), starting from what this device shows now. */
export function changeFontSize(step: 1 | -1, touch: boolean): void {
  const current = resolveEditorSettings(useEditorPrefs.getState().settings, touch).fontSize
  const next = Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, current + step))
  setEditorSetting('fontSize', next)
}

export function toggleWordWrap(touch: boolean): void {
  const current = resolveEditorSettings(useEditorPrefs.getState().settings, touch).wordWrap
  setEditorSetting('wordWrap', !current)
}

export function resetEditorSettings(): void {
  save(DEFAULT_EDITOR_SETTINGS)
}
