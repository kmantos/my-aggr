import store from '@/store'

/**
 * "Bigger chart headers" (car screens): the chart stats (1D, RSI...) are a
 * row of their own, under the header (above it when the header is at the
 * bottom), over the chart. Its height in em, 0 when there's no such row
 * (or the header faded out in fullscreen, the row with it)
 */
export function getStatsRowEm() {
  const settings = store.state.settings

  return settings.largeHeaders &&
    settings.showMarketStats &&
    !store.state.app.headerHidden
    ? 1.875
    : 0
}
