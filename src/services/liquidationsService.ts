import { Bar } from '@/components/chart/chart.d'
import { floorTimestampToTimeframe } from '@/utils/helpers'

/**
 * Past liquidations from Coinalyze (coinalyze.net), published every 5 minutes
 * by the "Liquidations data" GitHub job (scripts/liquidations.mjs) as one
 * file per coin and interval: the chart adds them to its past candles
 * (live liquidations come from the exchanges)
 */

interface LiquidationsFile {
  updated: number
  interval: number
  // candles before this have no data in this file
  from: number
  // market (uppercase) -> [time, longs, shorts]
  markets: { [market: string]: [number, number, number][] }
}

const BASE_URL = import.meta.env.VITE_APP_LIQUIDATIONS_URL

// finest first
const INTERVALS = [
  { name: '1min', seconds: 60 },
  { name: '5min', seconds: 300 },
  { name: '1hour', seconds: 3600 },
  { name: 'daily', seconds: 86400 }
]

// a file is downloaded again after this (published every 5 minutes)
const FILE_LIFETIME = 2 * 60 * 1000

class LiquidationsService {
  private files: {
    [url: string]: { time: number; promise: Promise<LiquidationsFile> }
  } = {}

  get isEnabled() {
    return !!BASE_URL
  }

  getUrl(file: string) {
    return BASE_URL + file
  }

  getFile(coin: string, interval: string): Promise<LiquidationsFile> {
    const url = this.getUrl(`${coin}-${interval}.json`)
    const cached = this.files[url]

    if (cached && Date.now() - cached.time < FILE_LIFETIME) {
      return cached.promise
    }

    const promise = fetch(url)
      .then(response => (response.ok ? response.json() : null))
      .catch(() => null)

    this.files[url] = { time: Date.now(), promise }

    return promise
  }

  /**
   * liquidations of the markets per candle, between from and to (seconds,
   * to excluded): every candle takes them from the finest interval covering it
   * @param markets ex: { BYBIT:BTCUSDT: 'BTC' } (market -> coin)
   * @returns bars with liquidations only (no price, empty)
   */
  async getBars(
    markets: { [market: string]: string },
    from: number,
    to: number,
    timeframe: number,
    isOdd: boolean
  ): Promise<Bar[]> {
    // candles made of whole intervals only (no 10s candles, no odd ones)
    const intervals = INTERVALS.filter(
      interval => timeframe % interval.seconds === 0
    )

    if (!BASE_URL || isOdd || !intervals.length) {
      return []
    }

    const bars: { [key: string]: Bar } = {}
    const coins = Array.from(new Set(Object.values(markets))).filter(Boolean)

    await Promise.all(
      coins.map(async coin => {
        const files = await Promise.all(
          intervals.map(interval => this.getFile(coin, interval.name))
        )

        // finest file covering a candle
        const getFileOf = (time: number) =>
          files.find(file => file && file.from <= time)

        for (const market in markets) {
          if (markets[market] !== coin) {
            continue
          }

          const key = market.toUpperCase()
          const separator = market.indexOf(':')

          for (const file of files) {
            const points = file && file.markets[key]

            if (!points) {
              continue
            }

            for (const [time, longs, shorts] of points) {
              const candle = floorTimestampToTimeframe(time, timeframe, isOdd)

              if (candle < from || candle >= to || getFileOf(candle) !== file) {
                continue
              }

              const id = market + candle

              if (!bars[id]) {
                bars[id] = {
                  time: candle,
                  exchange: market.slice(0, separator),
                  pair: market.slice(separator + 1),
                  open: null,
                  high: null,
                  low: null,
                  close: null,
                  vbuy: 0,
                  vsell: 0,
                  cbuy: 0,
                  csell: 0,
                  lbuy: 0,
                  lsell: 0,
                  empty: true
                }
              }

              // a liquidated long is a forced sell, a liquidated short a
              // forced buy
              bars[id].lsell += longs
              bars[id].lbuy += shorts
            }
          }
        }
      })
    )

    return Object.values(bars)
  }

  /**
   * when the data was last published (unix seconds), null if unavailable
   */
  async getUpdated(): Promise<number> {
    if (!BASE_URL) {
      return null
    }

    try {
      const response = await fetch(this.getUrl('status.json'), {
        cache: 'no-store'
      })

      return response.ok ? (await response.json()).updated : null
    } catch (error) {
      return null
    }
  }
}

export default new LiquidationsService()
