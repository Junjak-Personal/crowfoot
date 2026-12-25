import type { ViewerLocale } from './types.ts'

export const LOCALE_STORAGE_KEY = 'crowfoot.locale'
export const LOCALE_QUERY_PARAM = 'lang'

export const parseLocale = (
  raw: string | null | undefined,
): ViewerLocale | null => {
  if (!raw) return null
  const lower = raw.trim().toLowerCase()
  if (lower === 'ko' || lower.startsWith('ko-') || lower.startsWith('ko_')) {
    return 'ko'
  }
  if (lower === 'en' || lower.startsWith('en-') || lower.startsWith('en_')) {
    return 'en'
  }
  return null
}

export type DetectLocaleOptions = {
  readonly search?: string
  readonly storage?: Pick<Storage, 'getItem'> | null
  readonly navigatorLanguage?: string
}

/**
 * Resolves initial viewer locale with priority:
 * 1. URL query (`?lang=ko|en`)
 * 2. `localStorage` (`crowfoot.locale`)
 * 3. `navigator.language` (`ko*` -> `'ko'`, otherwise `'en'`)
 */
export const detectInitialLocale = (
  options: DetectLocaleOptions = {},
): ViewerLocale => {
  const search =
    options.search ??
    (typeof window !== 'undefined' ? window.location.search : '')
  if (search) {
    const fromUrl = parseLocale(
      new URLSearchParams(search).get(LOCALE_QUERY_PARAM),
    )
    if (fromUrl) return fromUrl
  }

  let storedRaw: string | null = null
  try {
    const storage =
      options.storage !== undefined
        ? options.storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null
    storedRaw = storage?.getItem(LOCALE_STORAGE_KEY) ?? null
  } catch {
    storedRaw = null
  }
  const fromStorage = parseLocale(storedRaw)
  if (fromStorage) return fromStorage

  const navLang =
    options.navigatorLanguage ??
    (typeof navigator !== 'undefined' ? navigator.language : '')
  if (parseLocale(navLang) === 'ko') return 'ko'

  return 'en'
}

export const persistLocale = (locale: ViewerLocale, syncUrl: boolean): void => {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  } catch {
    // Ignore storage quota or private-mode errors
  }

  if (!syncUrl) return
  try {
    const params = new URLSearchParams(window.location.search)
    params.set(LOCALE_QUERY_PARAM, locale)
    const qs = params.toString()
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
    window.history.replaceState(window.history.state, '', nextUrl)
  } catch {
    // Ignore restricted history contexts
  }
}
