import { useMemo } from 'react'
import { usePeople } from '@/store/people'
import type { Person } from '@/store/peopleModel'
import { usePresence } from '@/store/presence'
import { useRoom } from '@/store/room'

/**
 * Your people who are online (in a room or not) and not in the current room. Who is "here" can
 * only be told as the host: members don't get each other's public ids, so for a member the list
 * may include someone already in the room (rare: they would have to be one of your people).
 */
export function useOnlinePeople(): { online: Person[]; total: number } {
  const people = usePeople((s) => s.people)
  const presence = usePresence((s) => s.byId)
  const members = useRoom((s) => s.members)
  return useMemo(() => {
    const here = new Set(members.filter((m) => m.online).map((m) => m.publicId))
    const online = people.filter((p) => {
      const status = presence[p.publicId]?.status
      return (status === 'online' || status === 'in-room') && !here.has(p.publicId)
    })
    return { online, total: people.length }
  }, [people, presence, members])
}
