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
export const MAX_BARS_PER_CHUNKS = 10000
export const GRID_COLS = 24
export const PRODUCTS_EXPIRES_AFTER = 1000 * 60 * 60 * 24 * 7

// Crypto brand accent used for UI chrome (keep in sync with $brand in variables.scss)
export const ACCENT_COLOR = 'rgb(0, 209, 178)'

// price alert lines on charts (fixed look)
export const ALERT_LINE_COLOR = 'rgb(195,196,199)'
export const ALERT_LINE_STYLE = 2 // dashed
export const ALERT_LINE_WIDTH = 1

// trades panes: default buy / sell row colors (muted green / red)
export const TRADE_BUY_COLOR = 'rgb(79, 209, 197)'
export const TRADE_SELL_COLOR = 'rgb(255, 123, 120)'
