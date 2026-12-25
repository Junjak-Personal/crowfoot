import {
  createContext,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

export type TooltipSide = 'top' | 'bottom'

export type TooltipTriggerOptions = {
  readonly side?: TooltipSide
  readonly sideOffset?: number
  readonly collisionPadding?: number
}

type TooltipState = {
  readonly label: string
  readonly anchorRect: {
    readonly left: number
    readonly right: number
    readonly top: number
    readonly bottom: number
    readonly width: number
  }
  readonly side: TooltipSide
  readonly sideOffset: number
  readonly collisionPadding: number
} | null

type TooltipContextValue = {
  readonly show: (
    label: string,
    target: HTMLElement,
    options?: TooltipTriggerOptions,
  ) => void
  readonly hide: () => void
}

const TooltipContext = createContext<TooltipContextValue | null>(null)

const DEFAULT_SIDE_OFFSET = 8
const DEFAULT_COLLISION_PADDING = 8

/**
 * Single root tooltip host for the entire ERD viewer.
 * Avoids per-table/per-button tooltip providers to keep DOM & React tree flat,
 * flips automatically at viewport edges, and clamps within collisionPadding.
 */
export const RootTooltipProvider = ({
  children,
}: {
  readonly children: ReactNode
}) => {
  const [tooltip, setTooltip] = useState<TooltipState>(null)
  const [coords, setCoords] = useState<{
    readonly left: number
    readonly top: number
    readonly resolvedSide: TooltipSide
  } | null>(null)
  const tooltipRef = useRef<HTMLDivElement | null>(null)

  const show = useCallback(
    (label: string, target: HTMLElement, options?: TooltipTriggerOptions) => {
      const rect = target.getBoundingClientRect()
      setTooltip({
        label,
        anchorRect: {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          width: rect.width,
        },
        side: options?.side ?? 'bottom',
        sideOffset: options?.sideOffset ?? DEFAULT_SIDE_OFFSET,
        collisionPadding:
          options?.collisionPadding ?? DEFAULT_COLLISION_PADDING,
      })
    },
    [],
  )

  const hide = useCallback(() => {
    setTooltip(null)
    setCoords(null)
  }, [])

  useLayoutEffect(() => {
    if (!tooltip) {
      setCoords(null)
      return
    }
    const el = tooltipRef.current
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900
    const tipWidth = el ? el.offsetWidth : 0
    const tipHeight = el ? el.offsetHeight : 26
    const { anchorRect, side, sideOffset, collisionPadding } = tooltip

    const topCandidate = anchorRect.top - sideOffset - tipHeight
    const bottomCandidate = anchorRect.bottom + sideOffset

    let resolvedSide: TooltipSide = side
    if (
      side === 'bottom' &&
      bottomCandidate + tipHeight > vh - collisionPadding &&
      topCandidate >= collisionPadding
    ) {
      resolvedSide = 'top'
    } else if (
      side === 'top' &&
      topCandidate < collisionPadding &&
      bottomCandidate + tipHeight <= vh - collisionPadding
    ) {
      resolvedSide = 'bottom'
    }

    const rawTop = resolvedSide === 'top' ? topCandidate : bottomCandidate
    const clampedTop = Math.max(
      collisionPadding,
      Math.min(rawTop, vh - collisionPadding - tipHeight),
    )

    const anchorCenterX = anchorRect.left + anchorRect.width * 0.5
    const rawLeft = anchorCenterX - tipWidth * 0.5
    const clampedLeft = Math.max(
      collisionPadding,
      Math.min(rawLeft, vw - collisionPadding - tipWidth),
    )

    setCoords({ left: clampedLeft, top: clampedTop, resolvedSide })
  }, [tooltip])

  const value = useMemo(() => ({ show, hide }), [show, hide])

  return (
    <TooltipContext.Provider value={value}>
      {children}
      {tooltip ? (
        <div
          ref={tooltipRef}
          role="tooltip"
          data-testid="cf-root-tooltip"
          data-side={coords?.resolvedSide ?? tooltip.side}
          style={{
            position: 'fixed',
            left: coords ? coords.left : tooltip.anchorRect.left,
            top: coords
              ? coords.top
              : tooltip.side === 'top'
                ? tooltip.anchorRect.top - tooltip.sideOffset - 26
                : tooltip.anchorRect.bottom + tooltip.sideOffset,
            visibility: coords ? 'visible' : 'hidden',
            zIndex: 'var(--cf-z-tooltip)',
            pointerEvents: 'none',
            padding: '4px 8px',
            borderRadius: 'var(--cf-radius-sm, 6px)',
            background: '#1b202d',
            border: '1px solid var(--border-strong, #374154)',
            color: 'var(--foreground, #e8edf5)',
            fontFamily: 'var(--cf-font-sans)',
            fontSize: 11,
            fontWeight: 500,
            lineHeight: 1.4,
            whiteSpace: 'nowrap',
            boxShadow: '0 6px 18px rgba(0, 0, 0, 0.45)',
          }}
        >
          {tooltip.label}
        </div>
      ) : null}
    </TooltipContext.Provider>
  )
}

export const useTooltipTrigger = (
  label: string,
  options?: TooltipTriggerOptions,
) => {
  const ctx = useContext(TooltipContext)
  const side = options?.side
  const sideOffset = options?.sideOffset
  const collisionPadding = options?.collisionPadding

  const handlePointerEnter = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      ctx?.show(label, event.currentTarget, {
        side,
        sideOffset,
        collisionPadding,
      })
    },
    [ctx, label, side, sideOffset, collisionPadding],
  )

  const handlePointerLeave = useCallback(() => {
    ctx?.hide()
  }, [ctx])

  const handleFocus = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      ctx?.show(label, event.currentTarget, {
        side,
        sideOffset,
        collisionPadding,
      })
    },
    [ctx, label, side, sideOffset, collisionPadding],
  )

  const handleBlur = useCallback(() => {
    ctx?.hide()
  }, [ctx])

  return {
    onPointerEnter: handlePointerEnter,
    onPointerLeave: handlePointerLeave,
    onFocus: handleFocus,
    onBlur: handleBlur,
    'aria-label': label,
  }
}
