import aggregatorService from './aggregatorService'

/**
 * Stats of a coin for the chart header: 24h change (Binance spot), funding
 * rate and open interest (Binance USDⓈ-M perp), refreshed every 30s while a
 * chart shows that coin. The Coinbase premium is computed from the live
 * prices already received (Coinbase USD vs Binance USDT).
 */

export interface CoinStats {
  change24h?: number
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

    const [ticker, premium, openInterest] = await Promise.all([
      this.getJSON(`${SPOT_API}/ticker/24hr?symbol=${symbol}`),
      this.getJSON(`${FUTURES_API}/premiumIndex?symbol=${symbol}`),
      this.getJSON(`${FUTURES_API}/openInterest?symbol=${symbol}`)
    ])

    const values: CoinStats = {}

    if (ticker && ticker.priceChangePercent) {
      values.change24h = +ticker.priceChangePercent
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

  // Coinbase premium: COINBASE:<COIN>-USD minus BINANCE:<coin>usdt
  private onTickers = (tickers: { [market: string]: { price: number } }) => {
    for (const market in tickers) {
      if (tickers[market].price) {
        this.prices[market] = tickers[market].price
      }
    }

    for (const coin in this.subscriptions) {
      const coinbase = this.prices[`COINBASE:${coin}-USD`]
      const binance = this.prices[`BINANCE:${coin.toLowerCase()}usdt`]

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
