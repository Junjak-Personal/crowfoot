import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

export type ToastVariant = 'info' | 'success' | 'error'

type ToastItem = {
  readonly id: number
  readonly message: string
  readonly variant: ToastVariant
}

type ToastContextValue = {
  readonly pushToast: (message: string, variant?: ToastVariant) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

const VARIANT_BORDER: Readonly<Record<ToastVariant, string>> = {
  info: 'var(--cf-border-strong)',
  success: 'var(--cf-diff-added)',
  error: 'var(--cf-diff-removed)',
}

/**
 * Single root toast notification host for the entire viewer.
 */
export const RootToastProvider = ({
  children,
}: {
  readonly children: ReactNode
}) => {
  const [toasts, setToasts] = useState<readonly ToastItem[]>([])
  const nextIdRef = useRef(1)
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(
    new Map(),
  )

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const t of timers.values()) clearTimeout(t)
      timers.clear()
    }
  }, [])

  const pushToast = useCallback(
    (message: string, variant: ToastVariant = 'info') => {
      const id = nextIdRef.current++
      setToasts((prev) => [...prev.slice(-3), { id, message, variant }])
      const timer = setTimeout(() => {
        timersRef.current.delete(id)
        setToasts((prev) => prev.filter((item) => item.id !== id))
      }, 3200)
      timersRef.current.set(id, timer)
    },
    [],
  )

  const value = useMemo(() => ({ pushToast }), [pushToast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 ? (
        <div
          aria-live="polite"
          data-testid="cf-root-toast-stack"
          style={{
            position: 'fixed',
            right: 16,
            bottom: 64,
            zIndex: 'var(--cf-z-toast)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            pointerEvents: 'none',
            maxWidth: 360,
          }}
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              data-testid="cf-toast-item"
              style={{
                padding: '8px 12px',
                borderRadius: 'var(--cf-radius-md)',
                background: 'var(--cf-bg-elevated)',
                border: `1px solid ${VARIANT_BORDER[toast.variant]}`,
                color: 'var(--cf-text-primary)',
                fontSize: 12,
                boxShadow: 'var(--cf-shadow-md)',
              }}
            >
              {toast.message}
            </div>
          ))}
        </div>
      ) : null}
    </ToastContext.Provider>
  )
}

export const useToast = (): ((
  message: string,
  variant?: ToastVariant,
) => void) => {
  const ctx = useContext(ToastContext)
  return useCallback(
    (message: string, variant?: ToastVariant) => {
      ctx?.pushToast(message, variant)
    },
    [ctx],
  )
}
