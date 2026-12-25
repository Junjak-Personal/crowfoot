import {
  createContext,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react'

type TooltipState = {
  readonly label: string
  readonly x: number
  readonly y: number
} | null

type TooltipContextValue = {
  readonly show: (label: string, target: HTMLElement) => void
  readonly hide: () => void
}

const TooltipContext = createContext<TooltipContextValue | null>(null)

/**
 * Single root tooltip host for the entire ERD viewer.
 * Avoids per-table/per-button tooltip providers to keep DOM & React tree flat.
 */
export const RootTooltipProvider = ({
  children,
}: {
  readonly children: ReactNode
}) => {
  const [tooltip, setTooltip] = useState<TooltipState>(null)

  const show = useCallback((label: string, target: HTMLElement) => {
    const rect = target.getBoundingClientRect()
    setTooltip({
      label,
      x: rect.left + rect.width * 0.5,
      y: rect.bottom + 8,
    })
  }, [])

  const hide = useCallback(() => {
    setTooltip(null)
  }, [])

  const value = useMemo(() => ({ show, hide }), [show, hide])

  return (
    <TooltipContext.Provider value={value}>
      {children}
      {tooltip ? (
        <div
          role="tooltip"
          data-testid="cf-root-tooltip"
          style={{
            position: 'fixed',
            left: tooltip.x,
            top: tooltip.y,
            transform: 'translateX(-50%)',
            zIndex: 'var(--cf-z-tooltip)',
            pointerEvents: 'none',
            padding: '4px 8px',
            borderRadius: 'var(--ds-radius-control, var(--cf-radius-sm))',
            background: 'var(--foreground, #f1f5f9)',
            color: 'var(--background, #0f1115)',
            fontFamily: 'var(--cf-font-sans)',
            fontSize: 11,
            fontWeight: 500,
            lineHeight: 1.4,
            whiteSpace: 'nowrap',
            boxShadow: 'var(--cf-shadow-md)',
          }}
        >
          {tooltip.label}
        </div>
      ) : null}
    </TooltipContext.Provider>
  )
}

export const useTooltipTrigger = (label: string) => {
  const ctx = useContext(TooltipContext)

  const handlePointerEnter = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      ctx?.show(label, event.currentTarget)
    },
    [ctx, label],
  )

  const handlePointerLeave = useCallback(() => {
    ctx?.hide()
  }, [ctx])

  const handleFocus = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      ctx?.show(label, event.currentTarget)
    },
    [ctx, label],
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
