import { isTouchSupported } from './touchevent'

export const INFRAME = window !== window.top
// in-car browsers: Tesla, and Android Automotive cars (Polestar, Volvo, GM...)
export const IS_CAR_BROWSER = /tesla\/|qtcarbrowser|automotive|aaos/i.test(
  navigator.userAgent
)
// PC (not a touch screen, a car screen or a wide but short screen)
export function isDesktopDevice() {
  return !(
    isTouchSupported() ||
    IS_CAR_BROWSER ||
    (window.innerWidth >= 768 && window.innerHeight < 500)
  )
}
// charts in a workspace at most: 2 on phones (screens under 500px on their
// short side), 8 on other screens
export function getMaxCharts() {
  return Math.min(window.screen.width, window.screen.height) < 500 ? 2 : 8
}
export const MAX_BARS_PER_CHUNKS = 10000
export const GRID_COLS = 24
export const PRODUCTS_EXPIRES_AFTER = 1000 * 60 * 60 * 24 * 7

// Crypto brand accent used for UI chrome (keep in sync with $brand in variables.scss)
export const ACCENT_COLOR = 'rgb(0, 209, 178)'

// price alert lines on charts (fixed look)
export const ALERT_LINE_COLOR = 'rgb(195,196,199)'
export const ALERT_LINE_STYLE = 3 // large dashes (2 is so short it looks dotted)
export const ALERT_LINE_WIDTH = 1
// alert lines' opacity: active, and dimmed (just placed, deactivated, moved)
export const ALERT_LINE_OPACITY = 0.5
export const ALERT_LINE_DIM_OPACITY = 0.2
// a triggered alert: its line stays (hit effects) and its toast drains, ms
export const ALERT_HIT_DURATION = 5 * 60 * 1000
