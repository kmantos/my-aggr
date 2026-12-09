/**
 * RSI with Wilder's smoothing (the usual RSI, like TradingView), from the
 * closes oldest first: null without enough closes
 */
export function getRsi(closes: number[], length = 14): number | null {
  if (closes.length <= length) {
    return null
  }

  let gains = 0
  let losses = 0

  for (let i = 1; i <= length; i++) {
    const change = closes[i] - closes[i - 1]

    if (change > 0) {
      gains += change
    } else {
      losses -= change
    }
  }

  let averageGain = gains / length
  let averageLoss = losses / length

  for (let i = length + 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1]

    averageGain = (averageGain * (length - 1) + Math.max(change, 0)) / length
    averageLoss = (averageLoss * (length - 1) + Math.max(-change, 0)) / length
  }

  if (!averageLoss) {
    return averageGain ? 100 : 50
  }

  return 100 - 100 / (1 + averageGain / averageLoss)
}
