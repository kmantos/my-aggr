/**
 * BTC realized price and balanced price (bitcoin-data.com, free API:
 * 10 calls an hour and 15 a day per IP, no key). Their latest values
 * (/last) are fetched once a day and kept in this browser: every app load
 * reads the saved ones and only asks again after the day changed (local
 * time). A failed call (limit reached, offline) is tried again after an
 * hour at the earliest.
 */

export type OnchainKey = 'realizedPrice' | 'balancedPrice'

export interface OnchainValues {
  realizedPrice?: number
  balancedPrice?: number
}

interface CachedValue {
  // local day it was fetched on (YYYY-MM-DD)
  day: string
  value: number
  // day of the data (the free API is a few days behind)
  date?: string
}

interface Cache {
  values: { [key in OnchainKey]?: CachedValue }
  // last failed call per value (ms)
  failedAt: { [key in OnchainKey]?: number }
}

export const ONCHAIN_API = 'https://bitcoin-data.com/v1'
const STORAGE_KEY = 'btcOnchain'
const RETRY_DELAY = 60 * 60 * 1000
const ENDPOINTS: { [key in OnchainKey]: string } = {
  realizedPrice: 'realized-price',
  balancedPrice: 'balanced-price'
}

function getDay(time = Date.now()) {
  const date = new Date(time)

  return (
    date.getFullYear() +
    '-' +
    String(date.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(date.getDate()).padStart(2, '0')
  )
}

// { d, unixTs, realizedPrice } (or balancedPrice): the number that isn't
// the timestamp
function parseValue(key: OnchainKey, json: any) {
  if (!json || typeof json !== 'object') {
    return null
  }

  if (+json[key] > 0) {
    return +json[key]
  }

  for (const name in json) {
    if (name !== 'unixTs' && typeof json[name] === 'number' && json[name] > 0) {
      return json[name]
    }
  }

  return null
}

class OnchainService {
  private pending: Promise<OnchainValues>

  private readCache(): Cache {
    try {
      const cache = JSON.parse(localStorage.getItem(STORAGE_KEY))

      if (cache && cache.values) {
        return { values: cache.values, failedAt: cache.failedAt || {} }
      }
    } catch (error) {
      // no storage (private window): fetched again on the next load
    }

    return { values: {}, failedAt: {} }
  }

  private writeCache(cache: Cache) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
    } catch (error) {
      // no storage
    }
  }

  private toValues(cache: Cache): OnchainValues {
    const values: OnchainValues = {}

    for (const key in cache.values) {
      values[key] = cache.values[key].value
    }

    return values
  }

  // today's values: the saved ones, else fetched (once for every chart)
  get(): Promise<OnchainValues> {
    if (!this.pending) {
      this.pending = this.load().finally(() => (this.pending = null))
    }

    return this.pending
  }

  private async load() {
    const cache = this.readCache()
    const today = getDay()
    const now = Date.now()
    const keys = (Object.keys(ENDPOINTS) as OnchainKey[]).filter(
      key =>
        (!cache.values[key] || cache.values[key].day !== today) &&
        !(cache.failedAt[key] && now - cache.failedAt[key] < RETRY_DELAY)
    )

    if (keys.length) {
      await Promise.all(keys.map(key => this.fetchValue(key, cache, today)))
      this.writeCache(cache)
    }

    return this.toValues(cache)
  }

  private async fetchValue(key: OnchainKey, cache: Cache, today: string) {
    try {
      const response = await fetch(`${ONCHAIN_API}/${ENDPOINTS[key]}/last`)
      const json = response.ok ? await response.json() : null
      const value = parseValue(key, json)

      if (!value) {
        throw new Error('no value')
      }

      cache.values[key] = { day: today, value, date: json.d }
      delete cache.failedAt[key]
    } catch (error) {
      // the day's values stay until new ones come (yesterday's are close)
      cache.failedAt[key] = Date.now()
    }
  }

  // Settings > Status, without calling the API (15 calls a day)
  getStatus(): { state: 'up' | 'down'; label: string } {
    const cache = this.readCache()
    const today = getDay()
    const values = Object.values(cache.values)
    const failed = Object.keys(cache.failedAt).length > 0

    if (!values.length) {
      return {
        state: 'down',
        label: failed ? 'Limit reached, retry in 1h' : 'Not asked yet'
      }
    }

    const fresh = values.every(value => value.day === today)
    const date = values[0].date

    return {
      state: fresh && !failed ? 'up' : 'down',
      label:
        (fresh ? 'Fetched today' : 'Fetched ' + values[0].day) +
        (date ? ` · data of ${date}` : '')
    }
  }
}

export default new OnchainService()
