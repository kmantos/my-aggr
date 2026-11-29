import coinIconsSymbols from 'virtual:coin-icons'

// colored coin logos (see vite.coin-icons.js)
const COIN_ICONS = coinIconsSymbols.reduce(
  (acc, symbol) => {
    acc[symbol] = true
    return acc
  },
  {} as { [symbol: string]: boolean }
)

/**
 * url of the colored logo of a coin, null if there is none
 */
export function getCoinIcon(base: string) {
  // ex: 1000SHIB -> SHIB
  const symbol = base.replace(/^\d+M?(?=[A-Z])/, '')

  return COIN_ICONS[symbol]
    ? `${import.meta.env.BASE_URL}coins/${symbol}.svg`
    : null
}
