import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createViewerFixture } from '../demo/syntheticSchemas.ts'
import {
  detectInitialLocale,
  EN_MESSAGES,
  KO_MESSAGES,
  LOCALE_STORAGE_KEY,
  parseLocale,
} from '../i18n/index.ts'
import {
  RootTooltipProvider,
  useTooltipTrigger,
} from '../primitives/RootTooltip.tsx'
import { ErdViewer } from '../shell/ErdViewer.tsx'

const installCanvasStub = () => {
  const noop = () => {}
  const fakeCtx = {
    save: noop,
    restore: noop,
    setTransform: noop,
    translate: noop,
    scale: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    arc: noop,
    rect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    setLineDash: noop,
    fillText: noop,
    drawImage: noop,
    measureText: (text: string) => ({ width: text.length * 7 }),
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
  }

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => fakeCtx as unknown as CanvasRenderingContext2D,
  )
}

const collectLeafKeys = (
  record: Record<string, unknown>,
  prefix = '',
): string[] => {
  const keys: string[] = []
  for (const [key, value] of Object.entries(record)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'object' && value !== null) {
      keys.push(...collectLeafKeys(value as Record<string, unknown>, path))
    } else {
      keys.push(path)
    }
  }
  return keys.sort()
}

const collectLeafValues = (record: Record<string, unknown>): string[] => {
  const values: string[] = []
  for (const value of Object.values(record)) {
    if (typeof value === 'object' && value !== null) {
      values.push(...collectLeafValues(value as Record<string, unknown>))
    } else if (typeof value === 'string') {
      values.push(value)
    }
  }
  return values
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.localStorage.removeItem(LOCALE_STORAGE_KEY)
  window.history.replaceState(null, '', '/')
})

describe('i18n message dictionary parity', () => {
  it('has identical nested keys and zero empty values in en and ko dictionaries', () => {
    const enKeys = collectLeafKeys(EN_MESSAGES)
    const koKeys = collectLeafKeys(KO_MESSAGES)

    expect(koKeys).toEqual(enKeys)
    expect(enKeys.length).toBeGreaterThan(80)

    for (const val of collectLeafValues(EN_MESSAGES)) {
      expect(val.trim().length).toBeGreaterThan(0)
    }
    for (const val of collectLeafValues(KO_MESSAGES)) {
      expect(val.trim().length).toBeGreaterThan(0)
    }
  })

  it('parses locale strings safely', () => {
    expect(parseLocale('ko')).toBe('ko')
    expect(parseLocale('KO-KR')).toBe('ko')
    expect(parseLocale('en')).toBe('en')
    expect(parseLocale('en-US')).toBe('en')
    expect(parseLocale('ja')).toBeNull()
    expect(parseLocale('')).toBeNull()
    expect(parseLocale(null)).toBeNull()
  })

  it('resolves initial locale with priority: ?lang > localStorage > navigator.language > en', () => {
    const mockStorage = (val: string | null) => ({
      getItem: (key: string) => (key === LOCALE_STORAGE_KEY ? val : null),
    })

    expect(
      detectInitialLocale({
        search: '?lang=ko',
        storage: mockStorage('en'),
        navigatorLanguage: 'en-US',
      }),
    ).toBe('ko')

    expect(
      detectInitialLocale({
        search: '?lang=en',
        storage: mockStorage('ko'),
        navigatorLanguage: 'ko-KR',
      }),
    ).toBe('en')

    expect(
      detectInitialLocale({
        search: '',
        storage: mockStorage('ko'),
        navigatorLanguage: 'en-US',
      }),
    ).toBe('ko')

    expect(
      detectInitialLocale({
        search: '?lang=invalid',
        storage: mockStorage(null),
        navigatorLanguage: 'ko-KR',
      }),
    ).toBe('ko')

    expect(
      detectInitialLocale({
        search: '',
        storage: mockStorage(null),
        navigatorLanguage: 'ja-JP',
      }),
    ).toBe('en')
  })
})

describe('ErdViewer locale switching', () => {
  it('switches UI copy, localStorage, URL ?lang=, and DesignTheme lang between ko and en', () => {
    installCanvasStub()
    const fixture = createViewerFixture('30-auto')

    render(
      <ErdViewer
        schema={fixture.schema}
        diff={fixture.diff}
        groups={fixture.groups}
        memos={fixture.memos}
        initialLeftPaneOpen
        initialLocale="ko"
        syncUrl
      />,
    )

    const root = screen.getByTestId('cf-erd-viewer')
    expect(root.getAttribute('lang')).toBe('ko')
    expect(screen.getByTestId('cf-locale-toggle').textContent).toBe('KO')
    expect(screen.getByTestId('cf-toggle-left-pane').textContent).toContain(
      '테이블',
    )
    expect(screen.getByTestId('cf-open-palette').textContent).toContain('검색')
    expect(
      screen.getByTestId('cf-left-pane-search').getAttribute('placeholder'),
    ).toBe('테이블 필터...')

    // Switch to English
    fireEvent.click(screen.getByTestId('cf-locale-toggle'))
    expect(root.getAttribute('lang')).toBe('en')
    expect(screen.getByTestId('cf-locale-toggle').textContent).toBe('EN')
    expect(screen.getByTestId('cf-toggle-left-pane').textContent).toContain(
      'Tables',
    )
    expect(screen.getByTestId('cf-open-palette').textContent).toContain(
      'Search',
    )
    expect(
      screen.getByTestId('cf-left-pane-search').getAttribute('placeholder'),
    ).toBe('Filter tables...')
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en')
    expect(new URLSearchParams(window.location.search).get('lang')).toBe('en')

    // Switch back to Korean
    fireEvent.click(screen.getByTestId('cf-locale-toggle'))
    expect(root.getAttribute('lang')).toBe('ko')
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ko')
    expect(new URLSearchParams(window.location.search).get('lang')).toBe('ko')
  })
})

describe('RootTooltip placement and viewport collision', () => {
  const BottomTrigger = () => {
    const tip = useTooltipTrigger('확대', {
      side: 'top',
      sideOffset: 8,
      collisionPadding: 8,
    })
    return (
      <button type="button" data-testid="bottom-btn" {...tip}>
        +
      </button>
    )
  }

  it('places side="top" tooltips above bottom-edge controls within viewport collisionPadding', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1200,
    })
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 800,
    })

    render(
      <RootTooltipProvider>
        <BottomTrigger />
      </RootTooltipProvider>,
    )

    const trigger = screen.getByTestId('bottom-btn')
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      x: 1120,
      y: 760,
      left: 1120,
      top: 760,
      right: 1146,
      bottom: 786,
      width: 26,
      height: 26,
      toJSON: () => ({}),
    })

    fireEvent.pointerEnter(trigger)
    const tooltip = screen.getByTestId('cf-root-tooltip')
    expect(tooltip.textContent).toBe('확대')
    expect(tooltip.dataset.side).toBe('top')

    const topPx = Number.parseFloat(tooltip.style.top)
    // Placed strictly above trigger top (760 - 8 = 752 or lower after height)
    expect(topPx).toBeLessThanOrEqual(752)
    expect(topPx).toBeGreaterThanOrEqual(8)

    fireEvent.pointerLeave(trigger)
    expect(screen.queryByTestId('cf-root-tooltip')).toBeNull()
  })
})
