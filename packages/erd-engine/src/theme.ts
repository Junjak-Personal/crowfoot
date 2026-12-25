import type { TintColorKey } from './types.ts'

export type ErdTheme = {
  readonly background: string
  readonly dotColor: string
  readonly tableBg: string
  readonly tableHeaderBg: string
  readonly tableBorder: string
  readonly tableBorderHighlight: string
  readonly tableBorderActive: string
  readonly tableBorderSelected: string
  readonly textPrimary: string
  readonly textSecondary: string
  readonly textMuted: string
  readonly rowDivider: string
  readonly pkAccent: string
  readonly fkAccent: string
  readonly nullableIcon: string
  readonly edgeDefault: string
  readonly edgeHighlight: string
  readonly particleColor: string
  readonly groupBorder: string
  readonly groupChipBg: string
  readonly groupChipText: string
  readonly memoBg: string
  readonly memoBorder: string
  readonly marqueeFill: string
  readonly marqueeStroke: string
  readonly diffAdded: string
  readonly diffAddedBg: string
  readonly diffRemoved: string
  readonly diffRemovedBg: string
  readonly diffModified: string
  readonly diffModifiedBg: string
  readonly fontSans: string
  readonly fontMono: string
  readonly tints: Readonly<Record<TintColorKey, string>>
}

export const DEFAULT_THEME: ErdTheme = {
  background: '#0f1115',
  dotColor: 'transparent',
  tableBg: '#141821',
  tableHeaderBg: '#191e2a',
  tableBorder: '#272f3f',
  tableBorderHighlight: '#94a3b8',
  tableBorderActive: '#cbd5e1',
  tableBorderSelected: '#5ea9d6',
  textPrimary: '#e8edf5',
  textSecondary: '#b8c3d4',
  textMuted: '#78849a',
  rowDivider: '#1f2533',
  pkAccent: '#d9a441',
  fkAccent: '#5ea9d6',
  nullableIcon: '#5a657a',
  edgeDefault: '#3d4759',
  edgeHighlight: '#d9a441',
  particleColor: '#e8cb82',
  groupBorder: '#3b4457',
  groupChipBg: '#161a24',
  groupChipText: '#cbd5e1',
  memoBg: '#181c26',
  memoBorder: '#2f384a',
  marqueeFill: 'rgba(94, 169, 214, 0.12)',
  marqueeStroke: '#5ea9d6',
  diffAdded: '#4caf7d',
  diffAddedBg: 'rgba(76, 175, 125, 0.08)',
  diffRemoved: '#d96b6b',
  diffRemovedBg: 'rgba(217, 107, 107, 0.08)',
  diffModified: '#d49e3d',
  diffModifiedBg: 'rgba(212, 158, 61, 0.08)',
  fontSans:
    '"Pretendard Variable", "Pretendard JP", "Pretendard", -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
  fontMono:
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  tints: {
    sky: '#5ea9d6',
    teal: '#45a89d',
    green: '#4caf7d',
    gold: '#c9a648',
    orange: '#cf824c',
    vermilion: '#d96b6b',
    rose: '#cc6880',
    violet: '#9478cf',
    indigo: '#6f7dd1',
    steel: '#6c7a91',
  },
}

export const withAlpha = (hex: string, alpha: number): string => {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return hex
  const r = Number.parseInt(clean.slice(0, 2), 16)
  const g = Number.parseInt(clean.slice(2, 4), 16)
  const b = Number.parseInt(clean.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
