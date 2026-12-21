import store from '@/store'

// height of the stats row in em (33px)
export const STATS_ROW_EM = 2.0625

// phones: the thinner row (ChartStats.vue, own-row: 0.75em text)
export const PHONE_STATS_ROW_EM = 1.375

/**
 * "Car mode" and phones: the chart stats (1D, RSI...) are a
 * row of their own, under the header (above it when the header is at the
 * bottom), over the chart. Its height in em, 0 when there's no such row
 * (or the header faded out in fullscreen, the row with it)
 */
export function getStatsRowEm() {
  const settings = store.state.settings

  if (
    !settings.showMarketStats ||
    store.state.app.headerHidden ||
    isStatsRowOnTop()
  ) {
    return 0
  }

  if (settings.largeHeaders) {
    return STATS_ROW_EM
  }

  // same breakpoint as the row's CSS
  return window.matchMedia('(max-width: 600px)').matches
    ? PHONE_STATS_ROW_EM
    : 0
}

/**
 * "Car mode" in fullscreen, header at the bottom: the stats row floats over
 * the top of the chart (the chart runs under it, no room kept for it)
 */
export function isStatsRowOnTop() {
  const settings = store.state.settings

  return (
    store.state.app.isFullscreen &&
    settings.largeHeaders &&
    settings.showMarketStats &&
    settings.chartHeaderAtBottom
  )
}
