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
  dotColor: '#2a303c',
  tableBg: '#161922',
  tableHeaderBg: '#1e2330',
  tableBorder: '#2e3545',
  tableBorderHighlight: '#f59e0b',
  tableBorderActive: '#fbbf24',
  tableBorderSelected: '#38bdf8',
  textPrimary: '#f1f5f9',
  textSecondary: '#cbd5e1',
  textMuted: '#7c879d',
  rowDivider: '#222836',
  pkAccent: '#f59e0b',
  fkAccent: '#38bdf8',
  nullableIcon: '#64748b',
  edgeDefault: '#475569',
  edgeHighlight: '#f59e0b',
  particleColor: '#fde68a',
  groupBorder: '#475569',
  groupChipBg: '#1e2433',
  groupChipText: '#f8fafc',
  memoBg: '#1b202c',
  memoBorder: '#3b4459',
  marqueeFill: 'rgba(56, 189, 248, 0.14)',
  marqueeStroke: '#38bdf8',
  diffAdded: '#22c55e',
  diffAddedBg: 'rgba(34, 197, 94, 0.14)',
  diffRemoved: '#ef4444',
  diffRemovedBg: 'rgba(239, 68, 68, 0.14)',
  diffModified: '#f59e0b',
  diffModifiedBg: 'rgba(245, 158, 11, 0.14)',
  fontSans:
    '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif',
  fontMono:
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  tints: {
    sky: '#38bdf8',
    teal: '#14b8a6',
    green: '#22c55e',
    gold: '#eab308',
    orange: '#f97316',
    vermilion: '#ef4444',
    rose: '#f43f5e',
    violet: '#a855f7',
    indigo: '#6366f1',
    steel: '#64748b',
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
