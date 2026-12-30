/**
 * Swapno Credit Design Tokens
 * Derived from web `src/index.css` navy, white, and green palette.
 */
export const colors = {
  // Brand Navy & Blue
  navy950: "#0F2233",
  navy900: "#163047", // hsl(215 70% 22%) foreground / sidebar / hero dark
  navy800: "#174182", // hsl(215 70% 30%) primary
  navy700: "#1E5296",
  navy100: "#E4EDF7",
  navy50: "#F2F6FB",

  // Brand Green Accent
  green700: "#176E34", // hsl(140 65% 26%)
  green600: "#1C8740", // hsl(140 65% 32%) accent
  green100: "#E3F5E9",
  green50: "#F2FBF5",

  // Surfaces & Text
  background: "#F8FAFC", // hsl(210 20% 98%)
  card: "#FFFFFF",
  surfaceMuted: "#EEF3F8", // hsl(210 30% 95%)
  textPrimary: "#163047",
  textSecondary: "#475569",
  textMuted: "#64748B", // hsl(215 16% 47%)
  white: "#FFFFFF",

  // Borders & Status
  border: "#DFE7F0", // hsl(214 25% 90%)
  borderStrong: "#CBD5E1",
  danger: "#DC2626",
  dangerBg: "#FEF2F2",
  warning: "#B45309",
  warningBg: "#FFFBEB",
  info: "#1D4ED8",
  infoBg: "#EFF6FF",
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  full: 9999,
} as const;

export const touchTargetMin = 48;
