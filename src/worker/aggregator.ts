import {
  AggregatedTrade,
  Connection,
  ConnectingState,
  Ticker,
  Trade
} from '@/types/types'
import { exchanges, getExchangeById } from './exchanges'
import { getHms, parseMarket } from './helpers/utils'
import { getExchangeName } from '@/utils/exchangeNames'
import settings from './settings'

// liquidations older than this are not added to the current candle (see
// isReplayedLiquidation)
const LIQUIDATION_MAX_AGE = 60 * 1000

class Aggregator {
  ctx: Worker
  connections: { [name: string]: Connection } = {}
  connectionsCount = 0
  connectionChange = 0

  private tickersDelay = 10
  private baseAggregationTimeout = 50
  private onGoingAggregations: { [identifier: string]: AggregatedTrade } = {}
  private aggregationTimeouts: { [identifier: string]: number } = {}
  private pendingTrades: Trade[] = []
  // liquidations already received (key -> time received), to skip the ones
  // an exchange sends again
  private seenLiquidations = new Map<string, number>()
  // latest trade time of each exchange (its own clock): the age of its
  // liquidations is checked against it, not the device clock (a device clock
  // ahead of time would drop them all)
  private exchangeTimes: { [exchange: string]: number } = {}
  private tickers: {
    [marketId: string]: Ticker
  } = {}

  private _connectionChangeNoticeTimeout: number
  // markets asked for (connect), to show "Connecting 40/72"
  private expectedMarkets = new Set<string>()
  private connectingTimeout: number
  private connectingGaveUp = false
  // connection round (page load, markets added): its markets until they all
  // answered or the 20s limit, the charts show their loader meanwhile
  private roundMarkets = new Set<string>()
  // loader state last told to the page
  private loaderState: string
  private disconnectedExchanges = new Set<string>()
  private disconnectedNoticeTimeout: number
  // exchanges reconnecting after the page came back (progress notice)
  private reconnecting: {
    pending: Set<string>
    total: number
    timeout: number
  } = null

  constructor(worker: Worker) {
    this.bindExchanges()
    this.startTickersInterval()
    this.ctx = worker
    this.ctx.postMessage({
      op: 'hello'
    })
  }

  bindExchanges() {
    for (const exchange of exchanges) {
      exchange.on('subscribed', this.onSubscribed.bind(this, exchange.id))
      exchange.on('unsubscribed', this.onUnsubscribed.bind(this, exchange.id))
      exchange.on('error', this.onError.bind(this, exchange.id))
      exchange.on('open', this.onExchangeOpen.bind(this, exchange))
    }
  }

  bindTradesEvent() {
    for (const exchange of exchanges) {
      exchange.off('trades')
      exchange.off('liquidations')

      if (settings.aggregationLength > 0) {
        exchange.on('trades', this.aggregateTrades.bind(this))
        exchange.on('liquidations', this.aggregateLiquidations.bind(this))
      } else {
        exchange.on('trades', this.emitTrades.bind(this))
        exchange.on('liquidations', this.emitLiquidations.bind(this))
      }
    }

    if (settings.aggregationLength > 0) {
      this.startAggrInterval()
      console.debug(`[worker] bind trades: aggregation`)
    } else {
      this.clearInterval('aggr')

      // clear pending aggregations
      this.timeoutExpiredAggregations()
      this.emitPendingTrades()

      console.debug(`[worker] bind trades: simple`)
    }
  }

  emitTrades(trades: Trade[]) {
    // only the processed ones (the skipped ones have no amount: "$NaN")
    const processed: Trade[] = []

    for (let i = 0; i < trades.length; i++) {
      const trade = trades[i]
      const marketKey = trade.exchange + ':' + trade.pair

      if (!this.connections[marketKey] || !trade.size || !trade.price) {
        continue
      }

      if (!(this.exchangeTimes[trade.exchange] >= trade.timestamp)) {
        this.exchangeTimes[trade.exchange] = trade.timestamp
      }

      trade.count = trade.count || 1

      processed.push(this.processTrade(trade))
    }

    if (processed.length) {
      this.ctx.postMessage({
        op: 'trades',
        data: processed
      })
    }
  }

  aggregateTrades(trades: Trade[]) {
    const now = Date.now()

    for (let i = 0; i < trades.length; i++) {
      const trade = trades[i] as unknown as AggregatedTrade
      const marketKey = trade.exchange + ':' + trade.pair

      if (!this.connections[marketKey] || !trade.size || !trade.price) {
        continue
      }

      if (!(this.exchangeTimes[trade.exchange] >= trade.timestamp)) {
        this.exchangeTimes[trade.exchange] = trade.timestamp
      }

      if (this.onGoingAggregations[marketKey]) {
        const aggTrade = this.onGoingAggregations[marketKey]

        if (
          aggTrade.timestamp + settings.aggregationLength > trade.timestamp &&
          aggTrade.side === trade.side
        ) {
          aggTrade.size += trade.size
          aggTrade.price = trade.price
          aggTrade.value += trade.price * trade.size
          aggTrade.count += trade.count || 1
          continue
        } else {
          this.pendingTrades.push(this.processTrade(aggTrade))
        }
      }

      trade.value = trade.price * trade.size

      trade.count = trade.count || 1
      this.aggregationTimeouts[marketKey] = now + this.baseAggregationTimeout
      this.onGoingAggregations[marketKey] = trade
    }
  }

  emitLiquidations(trades: Trade[]) {
    const now = Date.now()
    const liquidations = []

    for (let i = 0; i < trades.length; i++) {
      const trade = trades[i]
      const marketKey = trade.exchange + ':' + trade.pair

      if (
        !this.connections[marketKey] ||
        this.isReplayedLiquidation(trade, now)
      ) {
        continue
      }

      liquidations.push(this.processLiquidation(trade))
    }

    if (liquidations.length) {
      this.ctx.postMessage({
        op: 'trades',
        data: liquidations
      })
    }
  }

  /**
   * liquidation to skip: already received, or too old (exchanges can send
   * their recent liquidations again, e.g. after a reconnect, and every one of
   * them landed on the last candle: a huge liquidation bar out of nowhere)
   */
  isReplayedLiquidation(trade: Trade, now: number) {
    const exchangeTime = this.exchangeTimes[trade.exchange] || now

    if (
      !trade.size ||
      !trade.price ||
      !(trade.timestamp > exchangeTime - LIQUIDATION_MAX_AGE)
    ) {
      return true
    }

    const key = `${trade.exchange}:${trade.pair}:${trade.timestamp}:${trade.side}:${trade.price}:${trade.size}`

    if (this.seenLiquidations.has(key)) {
      return true
    }

    this.seenLiquidations.set(key, now)

    if (this.seenLiquidations.size > 2000) {
      // older than the max age: rejected by the age check anyway
      for (const [seenKey, seenAt] of this.seenLiquidations) {
        if (seenAt < now - LIQUIDATION_MAX_AGE * 2) {
          this.seenLiquidations.delete(seenKey)
        }
      }
    }

    return false
  }

  aggregateLiquidations(trades: Trade[]) {
    const now = Date.now()

    for (let i = 0; i < trades.length; i++) {
      const trade = trades[i] as unknown as AggregatedTrade
      const marketKey = trade.exchange + ':' + trade.pair
      const tradeKey = 'liq_' + marketKey

      if (
        !this.connections[marketKey] ||
        this.isReplayedLiquidation(trade, now)
      ) {
        continue
      }

      if (this.onGoingAggregations[tradeKey]) {
        const aggTrade = this.onGoingAggregations[tradeKey]

        if (
          settings.aggregationLength > 0 &&
          aggTrade.timestamp + settings.aggregationLength > trade.timestamp &&
          aggTrade.side === trade.side
        ) {
          aggTrade.size += trade.size
          aggTrade.value += trade.price * trade.size
          aggTrade.count++
          continue
        } else {
          this.pendingTrades.push(this.processLiquidation(aggTrade))
        }
      }

      trade.count = 1
      trade.value = trade.price * trade.size
      this.aggregationTimeouts[tradeKey] = now + this.baseAggregationTimeout
      this.onGoingAggregations[tradeKey] = trade
    }
  }

  isAggregatedTrade(trade: Trade | AggregatedTrade): trade is AggregatedTrade {
    return !!(trade as AggregatedTrade).value
  }

  processTrade(trade: AggregatedTrade | Trade): Trade {
    const marketKey = trade.exchange + ':' + trade.pair

    trade.avgPrice = this.isAggregatedTrade(trade)
      ? trade.value / trade.size
      : trade.price

    trade.amount = trade.avgPrice * trade.size

    this.tickers[marketKey].updated = true
    this.tickers[marketKey].volume += trade.amount
    this.tickers[marketKey].volumeDelta +=
      trade.amount * (trade.side === 'buy' ? 1 : -1)
    this.tickers[marketKey].price = trade.price

    if (this.tickers[marketKey].initialPrice === null) {
      this.emitInitialPrice(marketKey, trade.price)
    }

    return trade
  }

  processLiquidation(trade: Trade): Trade {
    trade.amount = trade.price * trade.size

    trade.avgPrice = this.isAggregatedTrade(trade)
      ? trade.value / trade.size
      : trade.price

    return trade
  }

  timeoutExpiredAggregations() {
    const now = Date.now()

    const tradeKeys = Object.keys(this.onGoingAggregations)

    for (let i = 0; i < tradeKeys.length; i++) {
      const aggTrade = this.onGoingAggregations[tradeKeys[i]]

      if (now > this.aggregationTimeouts[tradeKeys[i]]) {
        if (aggTrade.liquidation) {
          this.pendingTrades.push(this.processLiquidation(aggTrade))
        } else {
          this.pendingTrades.push(this.processTrade(aggTrade))
        }

        delete this.onGoingAggregations[tradeKeys[i]]
      }
    }
  }

  emitInitialPrice(marketKey: string, price: number) {
    this.tickers[marketKey].initialPrice = price

    this.ctx.postMessage({
      op: 'price',
      data: {
        market: marketKey,
        price: price
      }
    })
  }

  emitPendingTrades() {
    if (settings.aggregationLength > 0) {
      this.timeoutExpiredAggregations()
    }

    if (this.pendingTrades.length) {
      this.ctx.postMessage({ op: 'trades', data: this.pendingTrades })

      this.pendingTrades.splice(0, this.pendingTrades.length)
    }
  }

  emitTickers() {
    if (this.connectionsCount) {
      const updatedTickers = {}
      for (const marketKey in this.tickers) {
        if (!this.tickers[marketKey].updated) {
          continue
        }

        updatedTickers[marketKey] = {
          price: this.tickers[marketKey].price,
          volume: this.tickers[marketKey].volume,
          volumeDelta: this.tickers[marketKey].volumeDelta
        }

        this.tickers[marketKey].updated = false
        this.tickers[marketKey].volume = 0
        this.tickers[marketKey].volumeDelta = 0
      }

      this.ctx.postMessage({ op: 'tickers', data: updatedTickers })
    }

    this['_tickersInterval'] = self.setTimeout(
      () => this.emitTickers(),
      this.tickersDelay
    )
  }

  onSubscribed(exchangeId, pair, url) {
    const marketKey = exchangeId + ':' + pair

    if (this.connections[marketKey]) {
      return
    }

    this.connections[marketKey] = {
      exchange: exchangeId,
      pair: pair
    }

    this.tickers[marketKey] = {
      volume: 0,
      volumeDelta: 0,
      initialPrice: null,
      price: null
    }

    this.connectionsCount = Object.keys(this.connections).length

    this.ctx.postMessage({
      op: 'connection',
      data: {
        pair,
        url,
        exchangeId
      }
    })

    this.noticeConnectionChange(1)

    this.refreshTickersDelay()
  }

  onUnsubscribed(exchangeId, pair) {
    const identifier = exchangeId + ':' + pair

    if (this.onGoingAggregations[identifier]) {
      delete this.onGoingAggregations[identifier]
    }

    if (this.connections[identifier]) {
      delete this.connections[identifier]
      delete this.tickers[identifier]

      this.connectionsCount = Object.keys(this.connections).length

      this.noticeConnectionChange(-1)

      this.refreshTickersDelay()
    }
  }

  noticeConnectionChange(change) {
    this.connectionChange += change

    // the reconnecting notice already covers it
    if (this.reconnecting) {
      this.connectionChange = 0
      return
    }

    if (this._connectionChangeNoticeTimeout) {
      clearTimeout(this._connectionChangeNoticeTimeout)
    }

    this._connectionChangeNoticeTimeout = setTimeout(() => {
      this._connectionChangeNoticeTimeout = null
      this.refreshConnectionsNotice()
    }, 150) as unknown as number
  }

  /**
   * one live notice: "Connecting 40/72" -> "Connected 72 markets ✓", or after
   * 20s which exchanges failed. Removed markets: "69 connections (-3)"
   */
  refreshConnectionsNotice() {
    const expected = [...this.expectedMarkets]
    const missing = expected.filter(market => !this.connections[market])
    const total = expected.length
    const connected = total - missing.length
    const change = this.connectionChange

    this.connectionChange = 0

    // a round shows its progress in the charts' loader: no notices
    const hadRound = this.roundMarkets.size > 0

    if (
      hadRound &&
      [...this.roundMarkets].every(market => this.connections[market])
    ) {
      this.roundMarkets.clear()
    }

    this.postLoaderState()

    if (!missing.length) {
      clearTimeout(this.connectingTimeout)
      this.connectingTimeout = null
      this.connectingGaveUp = false

      if (!change || hadRound) {
        return
      }

      this.ctx.postMessage({
        op: 'notice',
        data: {
          // teal (the app's info color), like the other notices
          id: 'connections',
          timeout: 3000,
          title: `Connected ${this.connectionsCount} markets ✓`
        }
      })

      return
    }

    // gave up (failure shown): only the success notice comes back
    if (this.connectingGaveUp) {
      return
    }

    if (!this.roundMarkets.size) {
      this.ctx.postMessage({
        op: 'notice',
        data: {
          id: 'connections',
          update: true,
          timeout: 0,
          title: `Connecting ${connected}/${total}`
        }
      })
    }

    if (!this.connectingTimeout) {
      this.connectingTimeout = setTimeout(
        () => this.endConnecting(),
        20000
      ) as unknown as number
    }
  }

  /**
   * the charts' loader: exchanges reconnecting (every chart), the markets of
   * a connection round still pending (the charts with those markets), or
   * false once everything answered or the 20s limits gave up
   */
  postLoaderState() {
    let state: ConnectingState = false

    if (this.reconnecting) {
      state = {
        label: 'Reconnecting',
        connected: this.reconnecting.total - this.reconnecting.pending.size,
        total: this.reconnecting.total
      }
    } else if (this.roundMarkets.size) {
      const markets = [...this.roundMarkets]

      state = {
        label: 'Connecting',
        markets,
        pending: markets.filter(market => !this.connections[market])
      }
    }

    const id = JSON.stringify(state)

    if (this.loaderState === id) {
      return
    }

    this.loaderState = id

    this.ctx.postMessage({ op: 'connecting', data: state })
  }

  endConnecting() {
    this.connectingTimeout = null

    // the round is over: the loader leaves whatever answered
    this.roundMarkets.clear()
    this.postLoaderState()

    const expected = [...this.expectedMarkets]
    const missing = expected.filter(market => !this.connections[market])

    if (!missing.length) {
      return
    }

    this.connectingGaveUp = true

    // failed markets by exchange: "KRAKEN (2), BITMEX"
    const byExchange = missing.reduce((output, market) => {
      const exchangeId = market.split(':')[0]
      output[exchangeId] = (output[exchangeId] || 0) + 1
      return output
    }, {} as { [exchangeId: string]: number })

    const failed = Object.keys(byExchange)
      .map(id =>
        byExchange[id] > 1
          ? `${getExchangeName(id)} (${byExchange[id]})`
          : getExchangeName(id)
      )
      .join(', ')

    this.ctx.postMessage({
      op: 'notice',
      data: {
        id: 'connections',
        type: 'error',
        timeout: 8000,
        title: `Connected ${expected.length - missing.length}/${
          expected.length
        } — ${failed} failed`
      }
    })
  }


  onError(exchangeId, event) {
    let message: string

    if (typeof event === 'string') {
      message = event
    } else if (event.message) {
      message = event.message
    }

    if (message) {
      // one notice for all the exchanges that dropped (e.g. after sleep)
      this.disconnectedExchanges.add(exchangeId)

      clearTimeout(this.disconnectedNoticeTimeout)
      this.disconnectedNoticeTimeout = setTimeout(() => {
        const list = [...this.disconnectedExchanges].map(getExchangeName)
        this.disconnectedExchanges.clear()

        this.ctx.postMessage({
          op: 'notice',
          data: {
            id: 'disconnected',
            type: 'error',
            timeout: 5000,
            title:
              list.length > 1
                ? `Connection lost: ${list.join(', ')}`
                : `${list[0]} disconnected unexpectedly (${message})`
          }
        })
      }, 500) as any
    }

    const api = event && event.target

    this.ctx.postMessage({
      op: 'error',
      data: {
        exchangeId,
        wasOpened: api ? api._wasOpened : null,
        originalUrl: api ? api._originalUrl : null,
        wasErrored: api ? api._wasErrored : null,
        url: api ? api.url : null
      }
    })
  }

  /**
   * Connect to a set of markets
   * @param {string[]} markets
   * @returns {Promise<any>} promises of connections
   * @memberof Server
   */
  async connect(markets: string[], trackingId?: string) {
    console.log(`[aggregator] connect`, markets)

    for (const market of markets) {
      this.expectedMarkets.add(market)
      this.roundMarkets.add(market)
    }

    // a new connection round: progress again (and a new 20s limit)
    this.connectingGaveUp = false
    clearTimeout(this.connectingTimeout)
    this.connectingTimeout = null

    // starts the 20s limit now, even if no market ever answers
    this.refreshConnectionsNotice()

    const marketsByExchange = markets.reduce((output, market) => {
      const [exchangeId, pair] = parseMarket(market)

      if (!exchangeId || !pair) {
        return {}
      }

      if (!output[exchangeId]) {
        output[exchangeId] = []
      }

      if (output[exchangeId].indexOf(market) === -1) {
        output[exchangeId].push(market)
      }

      return output
    }, {})

    const promises: Promise<any>[] = []

    for (const exchangeId in marketsByExchange) {
      const exchange = getExchangeById(exchangeId)

      if (exchange) {
        if (exchange.requiresProducts) {
          // shouldn't happen, products are ensured on the client before we get to this point
          await exchange.getProducts()
        }

        const estimatedTimeToConnectThemAll =
          exchange.getEstimatedTimeToConnect(
            marketsByExchange[exchangeId].length
          )

        if (estimatedTimeToConnectThemAll > 1000 * 20) {
          this.ctx.postMessage({
            op: 'notice',
            data: {
              id: exchangeId + '-connection-delay',
              type: 'warning',
              timeout: estimatedTimeToConnectThemAll,
              title: `Connecting to ${
                marketsByExchange[exchangeId].length
              } markets on ${exchangeId}\nThis will take about ${getHms(
                estimatedTimeToConnectThemAll,
                undefined,
                ' and '
              )}`
            }
          })
        }

        promises.push(
          (async () => {
            for (const market of marketsByExchange[exchangeId]) {
              try {
                await exchange.link(market)
              } catch (error) {
                console.error(error)
              }
            }
          })()
        )
      } else {
        console.error(`[worker.connect] unknown exchange ${exchangeId}`)
      }
    }

    await Promise.all(promises)

    if (trackingId) {
      this.ctx.postMessage({
        op: 'connect',
        trackingId
      })
    }
  }

  /**
   * Trigger unsubscribe to pairs on all activated exchanges
   * @param {string[]} pairs
   * @returns {Promise<void>} promises of disconnection
   * @memberof Server
   */
  async disconnect(markets: string[], trackingId?: string) {
    console.log(`[aggregator] disconnect`, markets)

    for (const market of markets) {
      this.expectedMarkets.delete(market)
    }

    const marketsByExchange = markets.reduce((output, market) => {
      const [exchangeId, pair] = parseMarket(market)

      if (!exchangeId || !pair) {
        return {}
      }

      if (!output[exchangeId]) {
        output[exchangeId] = []
      }

      if (output[exchangeId].indexOf(market) === -1) {
        output[exchangeId].push(market)
      }

      return output
    }, {})

    const promises: Promise<void>[] = []

    for (const exchangeId in marketsByExchange) {
      const exchange = getExchangeById(exchangeId)

      if (exchange) {
        promises.push(
          (async () => {
            for (const market of marketsByExchange[exchangeId]) {
              await exchange.unlink(market)
            }
          })()
        )
      }
    }

    await Promise.all(promises)

    if (trackingId) {
      this.ctx.postMessage({
        op: 'connect',
        trackingId
      })
    }
  }

  startTickersInterval() {
    if (this['_tickersInterval']) {
      return
    }
    this.emitTickers()
  }

  startAggrInterval() {
    if (this['_aggrInterval']) {
      this.clearInterval('aggr')
    }
    this['_aggrInterval'] = self.setInterval(
      this.emitPendingTrades.bind(this),
      Math.max(settings.aggregationLength, 50)
    )
  }

  clearInterval(name: string) {
    if (this['_' + name + 'Interval']) {
      clearInterval(this['_' + name + 'Interval'])
      this['_' + name + 'Interval'] = null
    }
  }

  async fetchExchangeProducts(
    { exchangeId, forceFetch }: { exchangeId: string; forceFetch?: boolean },
    trackingId
  ) {
    const productsData =
      await getExchangeById(exchangeId).getProducts(forceFetch)

    this.ctx.postMessage({
      op: 'fetchExchangeProducts',
      data: productsData,
      trackingId: trackingId
    })
  }

  formatExchangeProducts({ exchangeId, response }, trackingId: string) {
    let productsData = null

    try {
      productsData = getExchangeById(exchangeId).formatProducts(response)
    } catch (error) {
      console.error(error.message)

      this.ctx.postMessage({
        op: 'notice',
        data: {
          id: exchangeId + '-products',
          type: 'error',
          title: `Failed to format ${exchangeId}'s products`
        }
      })
    }

    this.ctx.postMessage({
      op: 'formatExchangeProducts',
      data: productsData,
      trackingId: trackingId
    })
  }

  configureAggregator({ key, value }) {
    if (typeof settings[key] === 'undefined' || settings[key] === value) {
      return
    }

    settings[key] = value

    if (key === 'aggregationLength') {
      const signChange = (this.baseAggregationTimeout || 1) * (value || 1) < 0
      this.baseAggregationTimeout = value
      this.bindTradesEvent()

      if (signChange) {
        const channel = value === -1 ? 'raw' : 'aggregated'
        const targetExchanges = []
        exchanges.forEach(exchange => {
          if (
            (exchange.id === 'BINANCE' || exchange.id === 'BINANCE_FUTURES') &&
            exchange.apis.length
          ) {
            targetExchanges.push(exchange.id)
            exchange.apis.forEach(api => api.close())
          }
        })

        if (targetExchanges.length) {
          this.ctx.postMessage({
            op: 'notice',
            data: {
              title: `Switching to → ${channel} trade data${targetExchanges
                .map(
                  exchangeId =>
                    `<div class="d-flex mt4"><i class="icon-${exchangeId} -center mr4"></i> ${exchangeId}</div>`
                )
                .join('')}`,
              html: true
            }
          })
        }
      }
    }
  }

  refreshTickersDelay() {
    const count = Object.keys(this.connections).length

    this.tickersDelay = Math.log(Math.exp(count / 20 + 1) * 200) * 100
    return this.tickersDelay
  }

  getAllTickers(payload, trackingId) {
    this.ctx.postMessage({
      op: 'getAllTickers',
      trackingId: trackingId,
      data: this.tickers
    })
  }

  clearReconnectionTimeout() {
    const reconnecting = []

    for (const exchange of exchanges) {
      if (exchange.reconnectAllClosedApis()) {
        reconnecting.push(exchange.id)
      }
    }

    if (!reconnecting.length) {
      return
    }

    // the charts' loader: "Reconnecting 3/8 exchanges" (a notice says which
    // ones failed after 20s)
    if (this.reconnecting) {
      clearTimeout(this.reconnecting.timeout)
    }

    this.reconnecting = {
      pending: new Set(reconnecting),
      total: reconnecting.length,
      timeout: setTimeout(
        () => this.endReconnecting(),
        20000
      ) as unknown as number
    }

    this.postLoaderState()
  }

  onExchangeOpen(exchange) {
    if (!this.reconnecting || !this.reconnecting.pending.has(exchange.id)) {
      return
    }

    // every connection of that exchange is back
    if (exchange.apis.some(api => api.readyState !== WebSocket.OPEN)) {
      return
    }

    this.reconnecting.pending.delete(exchange.id)

    if (this.reconnecting.pending.size) {
      this.postLoaderState()
    } else {
      this.endReconnecting()
    }
  }

  endReconnecting() {
    if (!this.reconnecting) {
      return
    }

    const { pending, total, timeout } = this.reconnecting
    const failed = [...pending].map(getExchangeName)

    clearTimeout(timeout)
    this.reconnecting = null

    this.postLoaderState()

    // the loader showed the progress: only failures get a notice
    if (!failed.length) {
      return
    }

    this.ctx.postMessage({
      op: 'notice',
      data: {
        id: 'reconnecting',
        type: 'error',
        timeout: 8000,
        title: `Connected ${total - failed.length}/${total} — ${failed.join(
          ', '
        )} failed`
      }
    })
  }
}

export default Aggregator
