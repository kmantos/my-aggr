import { Bar } from '@/components/chart/chart.d'
import {
  floorTimestampToTimeframe,
  handleFetchError,
  isOddTimeframe
} from '@/utils/helpers'

import store from '../store'
import { parseMarket } from './productsService'

export type InitialPrices = { [market: string]: number }

export interface HistoricalResponse {
  from: number
  to: number
  data: Bar[]
  initialPrices: InitialPrices
}

/**
 * Chart history from Binance public candles (no account, no server of ours):
 * Binance spot and Binance USDⓈ-M futures markets of a chart get their past
 * bars, buy / sell volumes come from the taker buy volume of each candle.
 * Other markets of the chart only have live bars.
 */
const SOURCES = {
  BINANCE: {
    url: 'https://data-api.binance.vision/api/v3/klines',
    limit: 1000,
    // second candles exist on spot only
    intervals: [1]
  },
  BINANCE_FUTURES: {
    url: 'https://fapi.binance.com/fapi/v1/klines',
    limit: 1500,
    intervals: []
  }
}

// candle intervals available on both (seconds -> binance name)
const INTERVALS: { [seconds: number]: string } = {
  1: '1s',
  60: '1m',
  180: '3m',
  300: '5m',
  900: '15m',
  1800: '30m',
  3600: '1h',
  7200: '2h',
  14400: '4h',
  21600: '6h',
  28800: '8h',
  43200: '12h',
  86400: '1d',
  604800: '1w'
}

// at most that many requests per market and fetch (older bars load on scroll)
const MAX_PAGES = 5

class HistoricalService {
  promisesOfData: { [keyword: string]: Promise<HistoricalResponse> } = {}

  /**
   * markets of a chart that have history (Binance spot / USDⓈ-M futures)
   */
  filterOutUnavailableMarkets(markets: string[]) {
    return markets.filter(market => {
      const [exchange, pair] = parseMarket(market)

      // coin margined futures (ex: btcusd_perp) are not on that api
      return !!SOURCES[exchange] && !/_/.test(pair)
    })
  }

  /**
   * largest Binance candle interval the timeframe is made of
   */
  getBaseInterval(exchange: string, timeframe: number) {
    let best = 0

    for (const seconds in INTERVALS) {
      const interval = +seconds

      if (
        interval < 60 &&
        SOURCES[exchange].intervals.indexOf(interval) === -1
      ) {
        continue
      }

      if (interval <= timeframe && timeframe % interval === 0) {
        best = Math.max(best, interval)
      }
    }

    return best
  }

  supportsTimeframe(timeframe: number, markets: string[]) {
    return markets.some(market => {
      const [exchange] = parseMarket(market)

      return SOURCES[exchange] && this.getBaseInterval(exchange, timeframe) > 0
    })
  }

  fetch(
    from: number,
    to: number,
    timeframe: number,
    markets: string[]
  ): Promise<HistoricalResponse> {
    const key = [from, to, timeframe, markets.join('+')].join('/')

    if (this.promisesOfData[key]) {
      return this.promisesOfData[key]
    }

    this.promisesOfData[key] = Promise.all(
      markets.map(market =>
        this.fetchMarket(market, from, to, timeframe).catch(error => {
          console.error(`[historical] ${market}`, error)
          return [] as Bar[]
        })
      )
    )
      .then(results => {
        const data = [].concat(...results).sort((a, b) => a.time - b.time)

        if (!data.length) {
          throw new Error('No more data')
        }

        const initialPrices: InitialPrices = {}

        for (const bar of data) {
          if (!initialPrices[bar.market]) {
            initialPrices[bar.market] = bar.close
          }
        }

        return {
          data,
          from: data[0].time,
          to: data[data.length - 1].time,
          initialPrices
        }
      })
      .catch(err => {
        handleFetchError(err)

        throw err
      })
      .finally(() => {
        store.commit('app/TOGGLE_LOADING', false)
        delete this.promisesOfData[key]
      })

    return this.promisesOfData[key]
  }

  async fetchMarket(
    market: string,
    from: number,
    to: number,
    timeframe: number
  ): Promise<Bar[]> {
    const [exchange, pair] = parseMarket(market)
    const source = SOURCES[exchange]
    const baseInterval = source ? this.getBaseInterval(exchange, timeframe) : 0

    if (!baseInterval) {
      return []
    }

    const isOdd = isOddTimeframe(timeframe)
    const preferQuoteCurrencySize = store.state.settings.preferQuoteCurrencySize
    const bars: { [time: number]: Bar & { market: string } } = {}

    let start = from
    let pages = 0

    while (start < to && pages++ < MAX_PAGES) {
      const url =
        `${source.url}?symbol=${pair.toUpperCase()}` +
        `&interval=${INTERVALS[baseInterval]}` +
        `&startTime=${Math.floor(start)}&endTime=${Math.floor(to) - 1}` +
        `&limit=${source.limit}`

      const response = await fetch(url)

      if (!response.ok) {
        throw new Error(`${exchange} history: ${response.status}`)
      }

      const candles = await response.json()

      if (!Array.isArray(candles) || !candles.length) {
        break
      }

      for (const candle of candles) {
        // [openTime, open, high, low, close, baseVolume, closeTime,
        //  quoteVolume, trades, takerBuyBase, takerBuyQuote, ...]
        const time = floorTimestampToTimeframe(
          candle[0] / 1000,
          timeframe,
          isOdd
        )
        const volume = preferQuoteCurrencySize ? +candle[7] : +candle[5]
        const buyVolume = preferQuoteCurrencySize ? +candle[10] : +candle[9]
        const buyRatio = volume ? buyVolume / volume : 0.5
        const trades = +candle[8]

        let bar = bars[time]

        if (!bar) {
          bar = bars[time] = {
            time,
            market,
            exchange,
            pair,
            open: +candle[1],
            high: +candle[2],
            low: +candle[3],
            close: +candle[4],
            vbuy: 0,
            vsell: 0,
            cbuy: 0,
            csell: 0,
            lbuy: 0,
            lsell: 0
          }
        } else {
          bar.high = Math.max(bar.high, +candle[2])
          bar.low = Math.min(bar.low, +candle[3])
          bar.close = +candle[4]
        }

        bar.vbuy += buyVolume
        bar.vsell += volume - buyVolume
        bar.cbuy += Math.round(trades * buyRatio)
        bar.csell += trades - Math.round(trades * buyRatio)
      }

      const lastOpenTime = candles[candles.length - 1][0]

      if (candles.length < source.limit) {
        break
      }

      start = lastOpenTime + baseInterval * 1000
    }

    return Object.values(bars)
  }
}

export default new HistoricalService()
