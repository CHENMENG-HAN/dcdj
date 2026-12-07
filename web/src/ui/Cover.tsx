import { useLayoutEffect, useRef, useState } from 'react'
import { MusicNotesIcon } from '@phosphor-icons/react'
import { coverSrc } from '@/lib/cover.ts'
import { cn } from '@/lib/utils.ts'
import { Skeleton } from './Skeleton.tsx'

export interface CoverProps {
  /** Remote artwork URL; https covers are loaded through the same-origin /api/cover proxy. */
  src?: string
  /** Decorative by default: the title next to the cover already names the track. */
  alt?: string
  /** Size and radius, e.g. "size-12 rounded-md". Defaults to a 48px square. */
  className?: string
  /**
   * `large` is for covers drawn big (above about 100px): it asks the proxy for a higher-resolution
   * variant. The regular image is shown first and the large one fades in over it once loaded, so
   * nothing flashes or goes blank in between (the small image is usually in the cache already).
   */
  size?: 'large'
}

type Status = 'loading' | 'loaded' | 'error'

export function Cover({ src, alt = '', className, size }: CoverProps) {
  // Remount when the source changes so a failed image does not poison the next one.
  return <CoverImage key={src ?? ''} src={src} alt={alt} className={className} size={size} />
}

function CoverImage({ src, alt, className, size }: CoverProps) {
  const url = coverSrc(src)
  const largeUrl = size === 'large' ? coverSrc(src, { size }) : undefined
  // The regular image is the base layer; with no distinct large variant there is just the base.
  const layered = largeUrl !== undefined && largeUrl !== url
  const [status, setStatus] = useState<Status>(url ? 'loading' : 'error')
  const [largeStatus, setLargeStatus] = useState<Status>('loading')
  const smallImg = useRef<HTMLImageElement>(null)
  const largeImg = useRef<HTMLImageElement>(null)

  // An image that finished loading before React attached its handlers (cached, or preloaded) has
  // already fired `load`: pick that up here, before paint, so it shows without a fade.
  useLayoutEffect(() => {
    if (smallImg.current?.complete && smallImg.current.naturalWidth > 0) setStatus('loaded')
    if (largeImg.current?.complete && largeImg.current.naturalWidth > 0) setLargeStatus('loaded')
  }, [])

  const box = cn('relative size-12 shrink-0 overflow-hidden rounded-md bg-surface-2', className)
  const largeOk = layered && largeStatus === 'loaded'
  // Nothing to show only when every image that could show has failed.
  const failed = status === 'error' && (!layered || largeStatus === 'error')

  if (failed) {
    return (
      <div className={cn(box, 'flex items-center justify-center text-xl text-text-subtle')} data-cover="fallback">
        <MusicNotesIcon aria-hidden />
      </div>
    )
  }
  const showing = status === 'loaded' || largeOk
  return (
    <div className={box} data-cover={showing ? 'loaded' : 'loading'}>
      {showing ? null : <Skeleton className="absolute inset-0 rounded-none" />}
      <img
        ref={smallImg}
        src={url}
        alt={alt}
        draggable={false}
        onLoad={() => setStatus('loaded')}
        onError={() => setStatus('error')}
        className={cn('size-full object-cover transition-opacity', status === 'loaded' ? 'opacity-100' : 'opacity-0', status === 'error' && 'hidden')}
      />
      {layered ? (
        // 180ms (--dur-base) cross-fade over the small image; instant under reduced motion.
        <img
          ref={largeImg}
          src={largeUrl}
          alt=""
          draggable={false}
          onLoad={() => setLargeStatus('loaded')}
          onError={() => setLargeStatus('error')}
          data-cover-large={largeStatus}
          className={cn(
            'absolute inset-0 size-full object-cover transition-opacity duration-(--dur-base) motion-reduce:transition-none',
            largeOk ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : null}
    </div>
  )
}
