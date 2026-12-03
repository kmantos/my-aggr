import aggregatorService from './aggregatorService'

/**
 * Stats of a coin for the chart header: change since the daily open at
 * 00:00 UTC (Binance spot, like TradingView's daily change), funding
 * rate and open interest (Binance USDⓈ-M perp), refreshed every 30s while a
 * chart shows that coin. The Coinbase premium is computed from the live
 * prices already received (Coinbase USD vs Binance USDT).
 */

export interface CoinStats {
  // % since today's daily open (00:00 UTC), live with the Binance price
  changeDay?: number
  funding?: number
  nextFunding?: number
  openInterest?: number
  coinbasePremium?: number
}

const REFRESH_INTERVAL = 30000
const SPOT_API = 'https://data-api.binance.vision/api/v3'
const FUTURES_API = 'https://fapi.binance.com/fapi/v1'

type Listener = (stats: CoinStats) => void

interface Subscription {
  stats: CoinStats
  listeners: Listener[]
  timer: number
  dailyOpen?: number
}

class MarketStatsService {
  private subscriptions: { [coin: string]: Subscription } = {}
  private prices: { [market: string]: number } = {}
  private listening = false

  subscribe(coin: string, listener: Listener) {
    coin = coin.toUpperCase()

    if (!this.subscriptions[coin]) {
      this.subscriptions[coin] = { stats: {}, listeners: [], timer: null }
      this.fetchStats(coin)
      this.subscriptions[coin].timer = window.setInterval(
        () => this.fetchStats(coin),
        REFRESH_INTERVAL
      )
    }

    const subscription = this.subscriptions[coin]
    subscription.listeners.push(listener)
    listener(subscription.stats)

    if (!this.listening) {
      aggregatorService.on('tickers', this.onTickers)
      this.listening = true
    }

    return () => this.unsubscribe(coin, listener)
  }

  private unsubscribe(coin: string, listener: Listener) {
    const subscription = this.subscriptions[coin]

    if (!subscription) {
      return
    }

    subscription.listeners = subscription.listeners.filter(
      fn => fn !== listener
    )

    if (!subscription.listeners.length) {
      clearInterval(subscription.timer)
      delete this.subscriptions[coin]
    }

    if (!Object.keys(this.subscriptions).length && this.listening) {
      aggregatorService.off('tickers', this.onTickers)
      this.listening = false
    }
  }

  private update(coin: string, values: CoinStats) {
    const subscription = this.subscriptions[coin]

    if (!subscription) {
      return
    }

    subscription.stats = { ...subscription.stats, ...values }

    for (const listener of subscription.listeners) {
      listener(subscription.stats)
    }
  }

  private async getJSON(url: string) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8000)

    try {
      const response = await fetch(url, { signal: controller.signal })

      return response.ok ? await response.json() : null
    } catch (error) {
      return null
    } finally {
      clearTimeout(timeout)
    }
  }

  private async fetchStats(coin: string) {
    const symbol = coin + 'USDT'

    const [klines, premium, openInterest] = await Promise.all([
      this.getJSON(`${SPOT_API}/klines?symbol=${symbol}&interval=1d&limit=1`),
      this.getJSON(`${FUTURES_API}/premiumIndex?symbol=${symbol}`),
      this.getJSON(`${FUTURES_API}/openInterest?symbol=${symbol}`)
    ])

    const values: CoinStats = {}

    // today's daily candle: [openTime, open, high, low, close, ...]
    const candle = Array.isArray(klines) && klines[0]
    const subscription = this.subscriptions[coin]

    if (candle && +candle[1] && subscription) {
      subscription.dailyOpen = +candle[1]
      values.changeDay = this.getChange(
        subscription.dailyOpen,
        this.prices[`BINANCE:${coin.toLowerCase()}usdt`] || +candle[4]
      )
    }

    if (premium && premium.lastFundingRate) {
      values.funding = +premium.lastFundingRate * 100
      values.nextFunding = +premium.nextFundingTime
    }

    if (openInterest && openInterest.openInterest && premium) {
      // in coins: converted with the mark price
      values.openInterest = +openInterest.openInterest * +premium.markPrice
    }

    this.update(coin, values)
  }

  private getChange(open: number, price: number) {
    return ((price - open) / open) * 100
  }

  // daily change with the live Binance price and
  // Coinbase premium: COINBASE:<COIN>-USD minus BINANCE:<coin>usdt
  private onTickers = (tickers: { [market: string]: { price: number } }) => {
    for (const market in tickers) {
      if (tickers[market].price) {
        this.prices[market] = tickers[market].price
      }
    }

    for (const coin in this.subscriptions) {
      const subscription = this.subscriptions[coin]
      const coinbase = this.prices[`COINBASE:${coin}-USD`]
      const binance = this.prices[`BINANCE:${coin.toLowerCase()}usdt`]

      if (binance && subscription.dailyOpen) {
        const change = this.getChange(subscription.dailyOpen, binance)

        if (change !== subscription.stats.changeDay) {
          this.update(coin, { changeDay: change })
        }
      }

      if (coinbase && binance) {
        const premium = coinbase - binance

        if (premium !== this.subscriptions[coin].stats.coinbasePremium) {
          this.update(coin, { coinbasePremium: premium })
        }
      }
    }
  }
}

export default new MarketStatsService()
