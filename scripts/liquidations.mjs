/**
 * Past liquidations for the charts, from Coinalyze (https://coinalyze.net).
 * Run every 5 minutes by .github/workflows/liquidations.yml, which publishes
 * the folder on the "liquidations" branch, read by the site
 * (src/services/liquidationsService.ts).
 *
 * node scripts/liquidations.mjs <folder>   (COINALYZE_API_KEY in the env)
 *
 * <folder>/<COIN>-<interval>.json, ex: BTC-1min.json
 *   { updated, interval, from, markets: { "BYBIT:BTCUSDT": [[time, longs, shorts], ...] } }
 *   time: candle start (unix seconds), longs / shorts liquidated in $, only
 *   candles with liquidations
 * <folder>/status.json: { updated, fetched: { [interval]: unix seconds } }
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const API_URL = 'https://api.coinalyze.net/v1'
const API_KEY = process.env.COINALYZE_API_KEY
const FOLDER = process.argv[2] || 'data'

const COINS = ['BTC', 'ETH']

// Coinalyze exchange code -> exchange id on the site
const EXCHANGES = {
  A: 'BINANCE_FUTURES',
  6: 'BYBIT',
  3: 'OKX',
  2: 'DERIBIT',
  4: 'HTX',
  F: 'BITFINEX',
  Y: 'GATE',
  H: 'HYPERLIQUID',
  K: 'KRAKEN',
  7: 'PHEMEX',
  S: 'ASTER'
}

// keep: how far back the file goes, every: how often it is fetched again,
// overlap: last part fetched again (its candles were still open)
const INTERVALS = {
  '1min': { seconds: 60, keep: 2 * 86400, every: 0, overlap: 15 * 60 },
  '5min': { seconds: 300, keep: 7 * 86400, every: 3600, overlap: 3600 },
  '1hour': { seconds: 3600, keep: 90 * 86400, every: 3600, overlap: 3 * 3600 },
  daily: {
    seconds: 86400,
    keep: 3 * 365 * 86400,
    every: 6 * 3600,
    overlap: 3 * 86400
  }
}

// Coinalyze keeps 1500 to 2000 candles of each intraday interval
const MAX_POINTS = 1500
// each market of a request counts as one call: 40 calls a minute per key
const CALLS_PER_MINUTE = 36
const SYMBOLS_PER_REQUEST = 20

const calls = []

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitForCalls(count) {
  for (;;) {
    const now = Date.now()

    while (calls.length && calls[0] < now - 61000) {
      calls.shift()
    }

    if (calls.length + count <= CALLS_PER_MINUTE) {
      break
    }

    await sleep(calls[0] + 61000 - now)
  }

  for (let i = 0; i < count; i++) {
    calls.push(Date.now())
  }
}

async function get(path, params = {}, count = 1) {
  const url = API_URL + path + '?' + new URLSearchParams(params)

  for (let attempt = 0; ; attempt++) {
    await waitForCalls(count)

    const response = await fetch(url, { headers: { api_key: API_KEY } })

    if (response.status === 429 && attempt < 3) {
      const retryAfter = +response.headers.get('retry-after') || 10
      console.log(`rate limited, waiting ${retryAfter}s`)
      await sleep(retryAfter * 1000 + 500)
      continue
    }

    if (!response.ok) {
      throw new Error(`${path}: ${response.status} ${await response.text()}`)
    }

    return response.json()
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(join(FOLDER, file), 'utf8'))
  } catch (error) {
    return fallback
  }
}

function writeJson(file, data) {
  writeFileSync(join(FOLDER, file), JSON.stringify(data))
}

/**
 * perpetual markets of the coins on the exchanges of the site
 * @returns {{ symbol: string, coin: string, market: string }[]}
 */
async function getMarkets() {
  const markets = await get('/future-markets')

  return markets
    .filter(
      market =>
        market.is_perpetual &&
        EXCHANGES[market.exchange] &&
        COINS.includes(market.base_asset) &&
        !COINS.includes(market.quote_asset)
    )
    .map(market => ({
      symbol: market.symbol,
      coin: market.base_asset,
      market:
        EXCHANGES[market.exchange] +
        ':' +
        market.symbol_on_exchange.toUpperCase()
    }))
}

async function updateInterval(name, markets, status, now) {
  const interval = INTERVALS[name]
  const fetched = status.fetched[name]
  const from = fetched
    ? Math.max(fetched - interval.overlap, now - interval.keep)
    : now - Math.min(interval.keep, MAX_POINTS * interval.seconds)

  for (const coin of COINS) {
    const coinMarkets = markets.filter(market => market.coin === coin)
    const file = `${coin}-${name}.json`
    const data = readJson(file, { markets: {} })
    const fresh = {}

    for (let i = 0; i < coinMarkets.length; i += SYMBOLS_PER_REQUEST) {
      const batch = coinMarkets.slice(i, i + SYMBOLS_PER_REQUEST)
      const results = await get(
        '/liquidation-history',
        {
          symbols: batch.map(market => market.symbol).join(','),
          interval: name,
          from,
          to: now,
          convert_to_usd: 'true'
        },
        batch.length
      )

      for (const result of results) {
        const market = batch.find(market => market.symbol === result.symbol)

        if (!market) {
          continue
        }

        fresh[market.market] = (fresh[market.market] || []).concat(
          result.history
            .map(point => [
              point.t,
              Math.round(point.l || 0),
              Math.round(point.s || 0)
            ])
            .filter(([, longs, shorts]) => longs || shorts)
        )
      }
    }

    const oldest = now - interval.keep
    const merged = {}

    for (const market of new Set([
      ...Object.keys(data.markets),
      ...Object.keys(fresh)
    ])) {
      // kept: older than what was just fetched, newer than the retention
      const kept = (data.markets[market] || []).filter(
        ([time]) => time >= oldest && time < from
      )
      const points = kept
        .concat(fresh[market] || [])
        .sort((a, b) => a[0] - b[0])

      if (points.length) {
        merged[market] = points
      }
    }

    writeJson(file, {
      updated: now,
      interval: interval.seconds,
      // candles before this have no data in this file
      from: Math.max(oldest, data.from || from),
      markets: merged
    })

    console.log(
      `${file}: ${Object.keys(merged).length} markets, ${Object.values(
        merged
      ).reduce((count, points) => count + points.length, 0)} candles`
    )
  }

  status.fetched[name] = now
}

async function main() {
  if (!API_KEY) {
    throw new Error(
      'COINALYZE_API_KEY is missing: add it in the repository settings, Secrets and variables > Actions'
    )
  }

  if (!existsSync(FOLDER)) {
    mkdirSync(FOLDER, { recursive: true })
  }

  const now = Math.floor(Date.now() / 1000)
  const status = readJson('status.json', { fetched: {} })
  const markets = await getMarkets()

  console.log(`${markets.length} markets`)

  for (const name in INTERVALS) {
    const fetched = status.fetched[name]

    if (!fetched || now - fetched >= INTERVALS[name].every) {
      await updateInterval(name, markets, status, now)
    }
  }

  status.updated = now
  writeJson('status.json', status)
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
