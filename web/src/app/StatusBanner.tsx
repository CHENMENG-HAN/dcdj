import { msg } from '@/i18n/index.ts'
import { Banner } from '@/ui/index.ts'
import type { ConnectionState, ControlBlock } from '@/types.ts'

export interface StatusBannerProps {
  block: ControlBlock
  connection: ConnectionState
  /** Why the connection is offline, when known. */
  offlineReason?: 'replaced'
  onRetry: () => void
}

/** The one strip above the player bar: connection trouble first, otherwise why controls are off. */
export function StatusBanner({ block, connection, offlineReason, onRetry }: StatusBannerProps) {
  if (connection === 'offline') {
    return <Banner action={{ label: msg.common.retry, onPress: onRetry }}>{offlineReason === 'replaced' ? msg.banner.replaced : msg.banner.offline}</Banner>
  }
  if (connection === 'reconnecting') return <Banner tone="info">{msg.banner.reconnecting}</Banner>
  if (block === 'join-voice') return <Banner>{msg.banner.joinVoice}</Banner>
  if (block === 'other-channel') return <Banner>{msg.banner.otherChannel}</Banner>
  return null
}
