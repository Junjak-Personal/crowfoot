import type { ReactNode, SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement> & {
  readonly size?: number
}

const IconSvg = ({
  size,
  children,
  ...rest
}: IconProps & { readonly size: number; readonly children: ReactNode }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    {...rest}
  >
    {children}
  </svg>
)

export const SidebarIcon = ({ size = 15, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="2" />
    <path d="M5.75 2.5v11" />
  </IconSvg>
)

export const SearchIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 3.25 3.25" />
  </IconSvg>
)

export const ZoomInIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="M7 5v4M5 7h4M10.5 10.5l3.25 3.25" />
  </IconSvg>
)

export const ZoomOutIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="M5 7h4M10.5 10.5l3.25 3.25" />
  </IconSvg>
)

export const FitViewIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="M2.5 5.5V3a.5.5 0 0 1 .5-.5h2.5M10.5 2.5H13a.5.5 0 0 1 .5.5v2.5M13.5 10.5V13a.5.5 0 0 1-.5.5h-2.5M5.5 13.5H3a.5.5 0 0 1-.5-.5v-2.5" />
  </IconSvg>
)

export const SparklesIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="M8 2 9.4 6.6 14 8 9.4 9.4 8 14 6.6 9.4 2 8l4.6-1.4Z" />
  </IconSvg>
)

export const LayersIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="M8 2 14 5.2 8 8.4 2 5.2 8 2Z" />
    <path d="M2 8.2 8 11.4 14 8.2" />
    <path d="M2 11.2 8 14.4 14 11.2" />
  </IconSvg>
)

export const EyeIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="M1.75 8s2.25-4 6.25-4 6.25 4 6.25 4-2.25 4-6.25 4-6.25-4-6.25-4Z" />
    <circle cx="8" cy="8" r="1.75" />
  </IconSvg>
)

export const EyeOffIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="M2.25 2.25 13.75 13.75" />
    <path d="M6.3 4.25A6.9 6.9 0 0 1 8 4c4 0 6.25 4 6.25 4a11.4 11.4 0 0 1-1.9 2.35M4.1 5.65A11.3 11.3 0 0 0 1.75 8s2.25 4 6.25 4c.6 0 1.15-.09 1.68-.24" />
  </IconSvg>
)

export const ChevronRightIcon = ({ size = 13, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </IconSvg>
)

export const ChevronDownIcon = ({ size = 13, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="m3.5 6 4.5 4.5L12.5 6" />
  </IconSvg>
)

export const CloseIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="m3.5 3.5 9 9M12.5 3.5l-9 9" />
  </IconSvg>
)

export const DownloadIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="M8 2.5v7.5M5 7.5 8 10.5 11 7.5M2.5 12.5h11" />
  </IconSvg>
)

export const FocusIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <circle cx="8" cy="8" r="3" />
    <path d="M8 1.75v2M8 12.25v2M1.75 8h2M12.25 8h2" />
  </IconSvg>
)

export const TableIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <rect x="2" y="2.5" width="12" height="11" rx="1.75" />
    <path d="M2 6h12M6 6v7.5" />
  </IconSvg>
)

export const DiffIcon = ({ size = 14, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="M5 3.5v4M3 5.5h4M3 11.5h4M9.5 5.5h3.5M9.5 11.5h3.5" />
  </IconSvg>
)

export const LinkIcon = ({ size = 13, ...rest }: IconProps) => (
  <IconSvg size={size} {...rest}>
    <path d="M6.5 9.5 9.5 6.5M5.5 6.5l-1.8 1.8a2.2 2.2 0 0 0 3.1 3.1l1.8-1.8M10.5 9.5l1.8-1.8a2.2 2.2 0 0 0-3.1-3.1L7.4 6.4" />
  </IconSvg>
)
