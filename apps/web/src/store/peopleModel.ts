import { LIMITS, MAX_PEOPLE, publicIdSchema, type PublicId } from '@codeshare/shared'
import { z } from 'zod'
import type { MemberInfo, RoomInfo } from './roomModel'

/*
 * "Your people": the hosts of rooms you joined, and the people who joined rooms you hosted. Kept
 * in this browser only (the server stores nothing). Only host↔member pairs are remembered: two
 * members of the same room never learn each other's public id.
 */

/**
 * At most this many people are remembered (the least recently met are dropped first). The same
 * bound as `presence:sync`, so the whole list can always be followed.
 */
export const PEOPLE_LIMIT = MAX_PEOPLE
/** At most this many blocked people are remembered (the oldest blocks are dropped first). */
export const BLOCKED_LIMIT = 200
/** Someone you haven't shared a room with for this long is forgotten. */
export const PEOPLE_TTL_MS = 90 * 24 * 60 * 60_000
/** `lastTogether` is refreshed at most this often, so member updates don't rewrite storage. */
export const TOUCH_INTERVAL_MS = 60_000

const nameSchema = z.string().max(LIMITS.maxNameLength)

const personSchema = z.object({
  publicId: publicIdSchema,
  name: nameSchema,
  /** They hosted a room you were in. */
  hostedMe: z.boolean(),
  /** They were in a room you hosted. */
  joinedMine: z.boolean(),
  firstMet: z.number(),
  lastTogether: z.number(),
})

const blockedSchema = z.object({
  publicId: publicIdSchema,
  name: nameSchema,
  blockedAt: z.number(),
})

export type Person = z.infer<typeof personSchema>
export type BlockedPerson = z.infer<typeof blockedSchema>

export interface PeopleData {
  /** Most recently met first. */
  people: Person[]
  /** Never remembered again until unblocked. Most recently blocked first. */
  blocked: BlockedPerson[]
}

export const EMPTY_PEOPLE: PeopleData = { people: [], blocked: [] }

/** Someone met in a room, and how. */
export interface Meeting {
  publicId: PublicId
  name: string
  relation: 'hostedMe' | 'joinedMine'
}

/** Reads stored data, keeping every valid entry (a bad one doesn't lose the rest). */
export function parsePeople(raw: string | null): PeopleData {
  if (raw === null) return EMPTY_PEOPLE
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return EMPTY_PEOPLE
  }
  if (typeof data !== 'object' || data === null) return EMPTY_PEOPLE
  const { people, blocked } = data as { people?: unknown; blocked?: unknown }
  return {
    people: validEntries(people, personSchema, (p) => p.publicId)
      .sort((a, b) => b.lastTogether - a.lastTogether)
      .slice(0, PEOPLE_LIMIT),
    blocked: validEntries(blocked, blockedSchema, (b) => b.publicId)
      .sort((a, b) => b.blockedAt - a.blockedAt)
      .slice(0, BLOCKED_LIMIT),
  }
}

function validEntries<T>(list: unknown, schema: z.ZodType<T>, key: (t: T) => string): T[] {
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  const out: T[] = []
  for (const item of list) {
    const parsed = schema.safeParse(item)
    if (!parsed.success || seen.has(key(parsed.data))) continue
    seen.add(key(parsed.data))
    out.push(parsed.data)
  }
  return out
}

export function serializePeople(data: PeopleData): string {
  return JSON.stringify({ v: 1, people: data.people, blocked: data.blocked })
}

/** Forgets people not met for PEOPLE_TTL_MS. Returns `data` itself if nothing changed. */
export function prunePeople(data: PeopleData, now: number): PeopleData {
  const cutoff = now - PEOPLE_TTL_MS
  const people = data.people.filter((p) => p.lastTogether >= cutoff)
  return people.length === data.people.length ? data : { ...data, people }
}

/**
 * Remembers the people met in a room, or refreshes them. Blocked people are skipped. Returns
 * `data` itself if nothing worth storing changed.
 */
export function recordMeetings(data: PeopleData, meetings: Meeting[], now: number): PeopleData {
  const blocked = new Set(data.blocked.map((b) => b.publicId))
  let people = data.people
  let changed = false
  for (const m of meetings) {
    if (blocked.has(m.publicId)) continue
    const i = people.findIndex((p) => p.publicId === m.publicId)
    const old = i >= 0 ? people[i] : undefined
    if (old === undefined) {
      people = [
        {
          publicId: m.publicId,
          name: m.name,
          hostedMe: m.relation === 'hostedMe',
          joinedMine: m.relation === 'joinedMine',
          firstMet: now,
          lastTogether: now,
        },
        ...people,
      ]
      changed = true
      continue
    }
    const touch = now - old.lastTogether >= TOUCH_INTERVAL_MS
    const next: Person = {
      ...old,
      name: m.name,
      hostedMe: old.hostedMe || m.relation === 'hostedMe',
      joinedMine: old.joinedMine || m.relation === 'joinedMine',
      lastTogether: touch ? now : old.lastTogether,
    }
    if (
      next.name === old.name &&
      next.hostedMe === old.hostedMe &&
      next.joinedMine === old.joinedMine &&
      !touch
    ) {
      continue
    }
    people = [next, ...people.filter((_, j) => j !== i)]
    changed = true
  }
  if (!changed) return data
  return {
    ...data,
    people: [...people].sort((a, b) => b.lastTogether - a.lastTogether).slice(0, PEOPLE_LIMIT),
  }
}

/** Updates a remembered person's name (e.g. from presence). Unknown people are not added. */
export function renamePersonIn(data: PeopleData, publicId: string, name: string): PeopleData {
  const i = data.people.findIndex((p) => p.publicId === publicId)
  const old = i >= 0 ? data.people[i] : undefined
  if (old === undefined || old.name === name) return data
  const people = data.people.slice()
  people[i] = { ...old, name }
  return { ...data, people }
}

export function removePerson(data: PeopleData, publicId: string): PeopleData {
  const people = data.people.filter((p) => p.publicId !== publicId)
  return people.length === data.people.length ? data : { ...data, people }
}

/** Forgets someone and never remembers them again (until unblocked). */
export function blockPerson(
  data: PeopleData,
  publicId: PublicId,
  name: string,
  now: number,
): PeopleData {
  const blocked = [
    { publicId, name, blockedAt: now },
    ...data.blocked.filter((b) => b.publicId !== publicId),
  ].slice(0, BLOCKED_LIMIT)
  return { people: data.people.filter((p) => p.publicId !== publicId), blocked }
}

export function unblockPerson(data: PeopleData, publicId: string): PeopleData {
  const blocked = data.blocked.filter((b) => b.publicId !== publicId)
  return blocked.length === data.blocked.length ? data : { ...data, blocked }
}

const DAY_MS = 24 * 60 * 60_000

/** "today", "yesterday", "5 days ago", "2 months ago" (in the browser's language). */
export function lastTogetherLabel(ts: number, now = Date.now(), locale?: string): string {
  const fmt = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  if (ts >= startOfToday) return fmt.format(0, 'day')
  const days = Math.ceil((startOfToday - ts) / DAY_MS)
  return days < 30 ? fmt.format(-days, 'day') : fmt.format(-Math.floor(days / 30), 'month')
}

/**
 * Who `info.you` meets in a room: as the host, everyone else; as a member, only the host. Members
 * without a public id (the server only shares host↔member ones) are skipped.
 */
export function meetingsInRoom(
  info: Pick<RoomInfo, 'you' | 'viewerRole'>,
  members: MemberInfo[],
  myPublicId: string | null,
): Meeting[] {
  const out: Meeting[] = []
  for (const m of members) {
    if (m.memberId === info.you || m.publicId === undefined || m.publicId === myPublicId) continue
    if (info.viewerRole === 'host') {
      out.push({ publicId: m.publicId, name: m.name, relation: 'joinedMine' })
    } else if (m.role === 'host') {
      out.push({ publicId: m.publicId, name: m.name, relation: 'hostedMe' })
    }
  }
  return out
}
