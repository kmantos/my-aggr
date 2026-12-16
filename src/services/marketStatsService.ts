import aggregatorService from './aggregatorService'

/**
 * Stats of a coin for the chart header: change since the daily open at
 * 00:00 UTC (Binance spot, like TradingView's daily change), funding
 * rate and open interest (Binance USDⓈ-M perp), refreshed every 30s while a
 * chart shows that coin. The Coinbase premium is computed from the live
 * prices already received (Coinbase USD vs Binance USDT).
 * BTC only: USDT dominance (USDT.D, CoinGecko, refreshed every minute) and
 * the BTC price divided by it (like TradingView's BTCUSD / USDT.D).
 */

export interface CoinStats {
  // % since today's daily open (00:00 UTC), live with the Binance price
  changeDay?: number
  funding?: number
  nextFunding?: number
  openInterest?: number
  coinbasePremium?: number
  // % of the whole crypto market cap (BTC only)
  usdtDominance?: number
  // BTC price / USDT.D (in %), live with the Binance price (BTC only)
  btcOverUsdtDominance?: number
  // live Binance price (realized / balanced price distance)
  price?: number
}

const REFRESH_INTERVAL = 30000
const SPOT_API = 'https://data-api.binance.vision/api/v3'
const FUTURES_API = 'https://fapi.binance.com/fapi/v1'
const GLOBAL_API = 'https://api.coingecko.com/api/v3/global'
// CoinGecko's free API: about 30 calls a minute for everyone on that IP
const DOMINANCE_REFRESH_INTERVAL = 60000
const DOMINANCE_COINS = ['BTC']

type Listener = (stats: CoinStats) => void

interface Subscription {
  stats: CoinStats
  listeners: Listener[]
  timer: number
  dominanceTimer?: number
  dailyOpen?: number
  // last Binance price from the API (no live Binance trades yet)
  lastPrice?: number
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

      if (DOMINANCE_COINS.includes(coin)) {
        this.fetchDominance(coin)
        this.subscriptions[coin].dominanceTimer = window.setInterval(
          () => this.fetchDominance(coin),
          DOMINANCE_REFRESH_INTERVAL
        )
      }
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
      clearInterval(subscription.dominanceTimer)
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
      subscription.lastPrice = +candle[4]
      values.price =
        this.prices[`BINANCE:${coin.toLowerCase()}usdt`] || +candle[4]
      values.changeDay = this.getChange(subscription.dailyOpen, values.price)
    }

    if (premium && premium.lastFundingRate) {
      values.funding = +premium.lastFundingRate * 100
      values.nextFunding = +premium.nextFundingTime
    }

    if (openInterest && openInterest.openInterest && premium) {
      // in coins: converted with the mark price
      values.openInterest = +openInterest.openInterest * +premium.markPrice
    }

    if (subscription && subscription.stats.usdtDominance) {
      values.btcOverUsdtDominance = this.getOverDominance(
        coin,
        subscription.stats.usdtDominance
      )
    }

    this.update(coin, values)
  }

  private async fetchDominance(coin: string) {
    const global = await this.getJSON(GLOBAL_API)
    const dominance =
      global &&
      global.data &&
      global.data.market_cap_percentage &&
      +global.data.market_cap_percentage.usdt

    if (!dominance || !this.subscriptions[coin]) {
      return
    }

    this.update(coin, {
      usdtDominance: dominance,
      btcOverUsdtDominance: this.getOverDominance(coin, dominance)
    })
  }

  private getOverDominance(coin: string, dominance: number) {
    const subscription = this.subscriptions[coin]
    const price =
      this.prices[`BINANCE:${coin.toLowerCase()}usdt`] ||
      (subscription && subscription.lastPrice)

    return price && dominance ? price / dominance : undefined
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
          this.update(coin, { changeDay: change, price: binance })
        }
      }

      const dominance = subscription.stats.usdtDominance

      if (binance && dominance) {
        const ratio = binance / dominance

        if (ratio !== subscription.stats.btcOverUsdtDominance) {
          this.update(coin, { btcOverUsdtDominance: ratio })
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
