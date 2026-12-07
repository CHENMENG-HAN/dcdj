import { msg } from '@/i18n/index.ts'
import type { RoomActivity } from '@/types.ts'

/**
 * Formats a room activity item into localized text using the active `msg` proxy.
 * Must be called during render (never cached in module state or `useMemo` without locale) so language switches apply at once.
 */
export function formatRoomActivity(activity: RoomActivity): string {
  const t = msg.roomActivity
  const name = activity.actor.name
  switch (activity.kind) {
    case 'join':
      return t.join(name)
    case 'leave':
      return t.leave(name)
    case 'play':
      return activity.count && activity.count > 1
        ? t.playMany(name, activity.count, activity.title, activity.placement)
        : t.play(name, activity.title, activity.placement)
    case 'skip':
      return t.skip(name, activity.title)
    case 'previous':
      return t.previous(name, activity.restarted === true)
    case 'like':
      return t.like(name)
  }
}
