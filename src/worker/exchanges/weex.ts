import Exchange from '../exchange'

/**
 * WEEX spot (WEEX_FUTURES has the perpetuals: same symbols, other servers)
 * https://www.weex.com/api-doc/products/spot/streams/public/Trades-Channel.md
 */
export default class WEEX extends Exchange {
  id = 'WEEX'
  // max 100 channels per connection
  protected maxConnectionsPerApi = 100
  protected delayBetweenMessages = 100
  protected endpoints = {
    // WEEX allows browser requests (CORS): no relay
    PRODUCTS: [{ url: 'https://api-spot.weex.com/api/v3/exchangeInfo', method: 'GET', proxy: false }]
  }

  async getUrl() {
    return 'wss://ws-spot.weex.com/v3/ws/public'
  }

  formatProducts(response) {
    const products = []

    for (const product of response.symbols || []) {
      if (product.status === 'TRADING' && product.enableTrade !== false) {
        products.push(product.symbol)
      }
    }

    return {
      products
    }
  }

  /**
   * Sub
   * @param {WebSocket} api
   * @param {string} pair
   */
  async subscribe(api, pair) {
    if (!(await super.subscribe(api, pair))) {
      return
    }

    api.send(
      JSON.stringify({
        method: 'SUBSCRIBE',
        params: [pair + '@trade'],
        id: Date.now()
      })
    )

    return true
  }

  /**
   * Unsub
   * @param {WebSocket} api
   * @param {string} pair
   */
  async unsubscribe(api, pair) {
    if (!(await super.unsubscribe(api, pair))) {
      return
    }

    api.send(
      JSON.stringify({
        method: 'UNSUBSCRIBE',
        params: [pair + '@trade'],
        id: Date.now()
      })
    )

    return true
  }

  formatTrade(trade, symbol) {
    return {
      exchange: this.id,
      pair: symbol,
      timestamp: +trade.T,
      price: +trade.p,
      // in coins
      size: +trade.q,
      // m: the maker was the buyer (aggressive sell)
      side: trade.m ? 'sell' : 'buy'
    }
  }

  onMessage(event, api) {
    const json = JSON.parse(event.data)

    if (!json) {
      return
    }

    // the server pings, the client answers (closed after 10 missed pongs)
    if (json.event === 'ping') {
      api.send(JSON.stringify({ method: 'PONG', id: 1 }))
      return
    }

    // "tradeSnapshot" (recent trades sent once on subscribe) is skipped
    if (json.e !== 'trade' || !Array.isArray(json.d)) {
      return
    }

    return this.emitTrades(
      api.id,
      json.d.map(trade => this.formatTrade(trade, json.s))
    )
  }
}
