/** Cursor/selection colours for collaborators, picked deterministically from the memberId. */
export const MEMBER_COLORS = [
  '#e06c75',
  '#d19a66',
  '#c6a700',
  '#5fa95f',
  '#2aa8b8',
  '#4f8fe6',
  '#b267e6',
  '#e5739c',
  '#3cb39b',
  '#c97a43',
] as const

const HEX_COLOR = /^#[0-9a-f]{6}$/i

export function colorForMember(memberId: string): { color: string; colorLight: string } {
  let hash = 0
  for (let i = 0; i < memberId.length; i++) hash = (hash * 31 + memberId.charCodeAt(i)) >>> 0
  const color = MEMBER_COLORS[hash % MEMBER_COLORS.length] ?? MEMBER_COLORS[0]
  return { color, colorLight: `${color}33` }
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value)
}
