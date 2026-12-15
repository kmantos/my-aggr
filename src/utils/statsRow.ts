import store from '@/store'

/**
 * "Car mode": the chart stats (1D, RSI...) are a
 * row of their own, under the header (above it when the header is at the
 * bottom), over the chart. Its height in em, 0 when there's no such row
 * (or the header faded out in fullscreen, the row with it)
 */
export function getStatsRowEm() {
  const settings = store.state.settings

  return settings.largeHeaders &&
    settings.showMarketStats &&
    !store.state.app.headerHidden &&
    !isStatsRowOnTop()
    ? 1.875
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
    settings.chartHeaderAtBottom
  )
}
