import { describe, expect, it } from 'vitest'
import { fileKind, previewOf } from './kinds'

const file = (name: string, type = '') => ({ name, type })
const voice = (name: string, type = '') => ({ name, type, voice: { durationMs: 1, peaks: '' } })

describe('previewOf', () => {
  it('shows pictures, videos and voice messages by type', () => {
    expect(previewOf(file('a.png', 'image/png'))).toEqual({ kind: 'image', type: 'image/png' })
    expect(previewOf(file('a.mp4', 'video/mp4'))).toEqual({ kind: 'video', type: 'video/mp4' })
    expect(previewOf(voice('a.webm', 'audio/webm;codecs=opus'))).toEqual({
      kind: 'audio',
      type: 'audio/webm',
    })
  })

  it('falls back to the extension when the type says nothing', () => {
    expect(previewOf(file('IMG_1.JPG'))).toEqual({ kind: 'image', type: 'image/jpeg' })
    expect(previewOf(voice('a.m4a', 'audio/x-m4a'))).toEqual({ kind: 'audio', type: 'audio/mp4' })
  })

  it('never shows anything that could run code', () => {
    expect(previewOf(file('a.svg', 'image/svg+xml'))).toBeNull()
    expect(previewOf(file('a.png', 'image/svg+xml'))).toBeNull()
    expect(previewOf(file('a.png', 'text/html'))).toBeNull()
    expect(previewOf(file('page.html', 'text/html'))).toBeNull()
  })

  it('leaves other files as cards', () => {
    expect(previewOf(file('notes.txt', 'text/plain'))).toBeNull()
    expect(previewOf(file('data.bin', 'application/octet-stream'))).toBeNull()
    expect(previewOf(file('song.mp3', 'audio/mpeg'))).toBeNull()
    // Nor is a picture that says it is a voice message shown as either.
    expect(previewOf(voice('a.png', 'image/png'))).toBeNull()
  })
})

describe('fileKind', () => {
  it('goes by the extension', () => {
    expect(fileKind(file('a.PNG'))).toBe('image')
    expect(fileKind(file('a.mkv'))).toBe('video')
    expect(fileKind(file('a.mp3'))).toBe('audio')
    expect(fileKind(file('report.pdf'))).toBe('document')
    expect(fileKind(file('a.zip'))).toBe('other')
    expect(fileKind(file('Makefile'))).toBe('other')
  })

  it('a program that claims to be a picture is not one', () => {
    expect(fileKind(file('holiday.png.exe', 'image/png'))).toBe('other')
  })
})
