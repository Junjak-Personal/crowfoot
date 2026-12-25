import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
} from 'react'
import { MESSAGES_BY_LOCALE, type ViewerMessages } from './messages.ts'
import type { ViewerLocale } from './types.ts'

export type I18nContextValue = {
  readonly locale: ViewerLocale
  readonly setLocale: (locale: ViewerLocale) => void
  readonly toggleLocale: () => void
  readonly t: ViewerMessages
}

const DEFAULT_CONTEXT: I18nContextValue = {
  locale: 'en',
  setLocale: () => {},
  toggleLocale: () => {},
  t: MESSAGES_BY_LOCALE.en,
}

const I18nContext = createContext<I18nContextValue>(DEFAULT_CONTEXT)

export const I18nProvider = ({
  locale,
  setLocale,
  children,
}: {
  readonly locale: ViewerLocale
  readonly setLocale: (locale: ViewerLocale) => void
  readonly children: ReactNode
}) => {
  const toggleLocale = useCallback(() => {
    setLocale(locale === 'ko' ? 'en' : 'ko')
  }, [locale, setLocale])

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t: MESSAGES_BY_LOCALE[locale],
    }),
    [locale, setLocale, toggleLocale],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export const useI18n = (): I18nContextValue => useContext(I18nContext)
