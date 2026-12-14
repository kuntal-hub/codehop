import { beforeEach, describe, expect, it, vi } from 'vitest'
import { local } from '@/lib/storage'

// Tests run in Node, which has no localStorage.
const stored = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => stored.set(k, v),
  removeItem: (k: string) => stored.delete(k),
})
import {
  DEFAULT_EDITOR_SETTINGS,
  FONT_SIZE,
  changeFontSize,
  isDefaultSettings,
  parseEditorSettings,
  resetEditorSettings,
  resolveEditorSettings,
  setEditorSetting,
  useEditorPrefs,
} from './editorPrefs'

beforeEach(() => {
  local.remove('editor')
  useEditorPrefs.setState({ settings: DEFAULT_EDITOR_SETTINGS })
})

describe('parseEditorSettings', () => {
  it('gives the defaults for nothing saved or a broken value', () => {
    expect(parseEditorSettings(null)).toEqual(DEFAULT_EDITOR_SETTINGS)
    expect(parseEditorSettings('not json')).toEqual(DEFAULT_EDITOR_SETTINGS)
    expect(parseEditorSettings('[1,2]')).toEqual(DEFAULT_EDITOR_SETTINGS)
  })

  it('keeps valid fields and drops invalid ones', () => {
    const parsed = parseEditorSettings(
      JSON.stringify({
        fontSize: 18,
        wordWrap: true,
        minimap: 'yes',
        suggestions: false,
        tabSize: 3,
        lineNumbers: false,
        whitespace: true,
        extra: 1,
      }),
    )
    expect(parsed).toEqual({
      ...DEFAULT_EDITOR_SETTINGS,
      fontSize: 18,
      wordWrap: true,
      suggestions: false,
      lineNumbers: false,
      whitespace: true,
    })
  })

  it('refuses font sizes out of range or not whole', () => {
    for (const fontSize of [FONT_SIZE.min - 1, FONT_SIZE.max + 1, 12.5, '14']) {
      expect(parseEditorSettings(JSON.stringify({ fontSize })).fontSize).toBeNull()
    }
  })
})

describe('resolveEditorSettings', () => {
  it('uses the device defaults for font size and word wrap', () => {
    expect(resolveEditorSettings(DEFAULT_EDITOR_SETTINGS, false)).toMatchObject({
      fontSize: 13,
      wordWrap: false,
    })
    expect(resolveEditorSettings(DEFAULT_EDITOR_SETTINGS, true)).toMatchObject({
      fontSize: 14,
      wordWrap: true,
    })
  })

  it('uses the chosen values on every device', () => {
    const s = { ...DEFAULT_EDITOR_SETTINGS, fontSize: 20, wordWrap: false }
    expect(resolveEditorSettings(s, true)).toMatchObject({ fontSize: 20, wordWrap: false })
  })
})

describe('editor settings store', () => {
  it('saves a change and reloads it', () => {
    setEditorSetting('minimap', true)
    setEditorSetting('tabSize', 4)
    expect(useEditorPrefs.getState().settings).toMatchObject({ minimap: true, tabSize: 4 })
    expect(parseEditorSettings(local.get('editor'))).toEqual(useEditorPrefs.getState().settings)
  })

  it('changes the font size within limits, starting from the device default', () => {
    changeFontSize(1, false)
    expect(useEditorPrefs.getState().settings.fontSize).toBe(14)
    setEditorSetting('fontSize', FONT_SIZE.max)
    changeFontSize(1, false)
    expect(useEditorPrefs.getState().settings.fontSize).toBe(FONT_SIZE.max)
    setEditorSetting('fontSize', FONT_SIZE.min)
    changeFontSize(-1, true)
    expect(useEditorPrefs.getState().settings.fontSize).toBe(FONT_SIZE.min)
  })

  it('resets to the defaults and forgets what was saved', () => {
    setEditorSetting('suggestions', false)
    expect(isDefaultSettings(useEditorPrefs.getState().settings)).toBe(false)
    resetEditorSettings()
    expect(useEditorPrefs.getState().settings).toEqual(DEFAULT_EDITOR_SETTINGS)
    expect(isDefaultSettings(useEditorPrefs.getState().settings)).toBe(true)
    expect(local.get('editor')).toBeNull()
  })
})
