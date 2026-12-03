import WEEX from './weex'

/**
 * WEEX USDT perpetuals, same trades channel as the spot one
 * https://www.weex.com/api-doc/products/futures/streams/public/Trades-Channel.md
 */
export default class WEEX_FUTURES extends WEEX {
  id = 'WEEX_FUTURES'
  protected endpoints = {
    // WEEX allows browser requests (CORS): no relay
    PRODUCTS: [{ url: 'https://api-contract.weex.com/capi/v3/market/exchangeInfo', method: 'GET', proxy: false }]
  }

  async getUrl() {
    return 'wss://ws-contract.weex.com/v3/ws/public'
  }

  formatProducts(response) {
    const products = []

    // crypto perpetuals (not the TRADIFI_PERPETUAL stocks / commodities)
    for (const product of response.symbols || []) {
      if (product.contractType === 'PERPETUAL') {
        products.push(product.symbol)
      }
    }

    return {
      products
    }
  }
}
