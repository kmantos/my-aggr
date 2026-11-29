import Exchange from '../exchange'

import Aster from './aster'
import Binance from './binance'
import BinanceFutures from './binance_futures'
import BinanceUs from './binance_us'
import Bitfinex from './bitfinex'
import Bitget from './bitget'
import Bitmart from './bitmart'
import Bitstamp from './bitstamp'
import Bitunix from './bitunix'
import Bybit from './bybit'
import Coinbase from './coinbase'
import CryptoCom from './cryptocom'
import Deribit from './deribit'
import Gateio from './gateio'
import Huobi from './huobi'
import Hyperliquid from './hyperliquid'
import Kraken from './kraken'
import Kucoin from './kucoin'
import Mexc from './mexc/mexc'
import Okex from './okex'
import Phemex from './phemex'
import Poloniex from './poloniex'

export const exchanges = [
  new Aster(),
  new BinanceFutures(),
  new BinanceUs(),
  new Kraken(),
  new Huobi(),
  new Binance(),
  new Bitfinex(),
  new Bitstamp(),
  new Coinbase(),
  new Okex(),
  new Poloniex(),
  new Deribit(),
  new Bybit(),
  new Phemex(),
  new Mexc(),
  new Kucoin(),
  new Bitget(),
  new Bitunix(),
  new Gateio(),
  new CryptoCom(),
  new Bitmart(),
  new Hyperliquid(),
] as Exchange[]

export function getExchangeById(id: string) {
  for (const exchange of exchanges) {
    if (exchange.id.toLowerCase() === id.toLowerCase()) {
      return exchange
    }
  }
}
