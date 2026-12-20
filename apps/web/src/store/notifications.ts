import { create } from 'zustand'
import {
  addEntry,
  markAllRead,
  type ChatNotifyPref,
  type NotificationEntry,
} from '@/lib/notifications/model'
import { local } from '@/lib/storage'

interface NotificationsState {
  /** This page session's notifications, newest first. Never stored. */
  entries: NotificationEntry[]
  /** Do not disturb: notifications only go to the list (urgent ones still toast). */
  dnd: boolean
  /** Browser notifications while Codehop is in the background (needs the browser's permission). */
  browser: boolean
  chat: ChatNotifyPref
}

function loadChatPref(): ChatNotifyPref {
  const v = local.get('notify.chat')
  return v === 'replies' || v === 'off' ? v : 'all'
}

export const useNotifications = create<NotificationsState>(() => ({
  entries: [],
  dnd: local.get('notify.dnd') === '1',
  browser: local.get('notify.browser') === '1',
  chat: loadChatPref(),
}))

export function pushEntry(entry: NotificationEntry): void {
  useNotifications.setState((s) => ({ entries: addEntry(s.entries, entry) }))
}

export function markNotificationsRead(): void {
  useNotifications.setState((s) => ({ entries: markAllRead(s.entries) }))
}

export function clearNotifications(): void {
  useNotifications.setState({ entries: [] })
}

export function setDnd(on: boolean): void {
  local.set('notify.dnd', on ? '1' : '0')
  useNotifications.setState({ dnd: on })
}

/** Stores the choice only; asking the browser for permission is the caller's job. */
export function setBrowserPref(on: boolean): void {
  local.set('notify.browser', on ? '1' : '0')
  useNotifications.setState({ browser: on })
}

export function setChatPref(pref: ChatNotifyPref): void {
  local.set('notify.chat', pref)
  useNotifications.setState({ chat: pref })
}
