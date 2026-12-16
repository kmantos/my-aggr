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
  // why it failed (Settings > Status)
  errors?: { [key in OnchainKey]?: string }
}

export const ONCHAIN_API = 'https://bitcoin-data.com/v1'
const STORAGE_KEY = 'btcOnchain'
// over the limit: the API's hour; any other error: sooner
const LIMIT_RETRY_DELAY = 60 * 60 * 1000
const ERROR_RETRY_DELAY = 10 * 60 * 1000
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
  private memory: Cache
  private listeners: ((values: OnchainValues) => void)[] = []

  // new values fetched (a retry): returns the unsubscribe
  onChange(listener: (values: OnchainValues) => void) {
    this.listeners.push(listener)

    return () => {
      this.listeners = this.listeners.filter(other => other !== listener)
    }
  }

  private readCache(): Cache {
    try {
      const cache = JSON.parse(localStorage.getItem(STORAGE_KEY))

      if (cache && cache.values) {
        return {
          values: cache.values,
          failedAt: cache.failedAt || {},
          errors: cache.errors || {}
        }
      }
    } catch (error) {
      // no storage (private window): fetched again on the next load
    }

    return this.memory || { values: {}, failedAt: {}, errors: {} }
  }

  private writeCache(cache: Cache) {
    // no storage: at least not asked again until the page reloads
    this.memory = cache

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

  // today's values: the saved ones, else fetched (once for every chart).
  // retry: Settings > Status "Check" asks again right away after a failure
  get(retry = false): Promise<OnchainValues> {
    if (!this.pending) {
      this.pending = this.load(retry).finally(() => (this.pending = null))
    }

    return this.pending
  }

  private async load(retry: boolean) {
    const cache = this.readCache()
    const today = getDay()
    const now = Date.now()
    const keys = (Object.keys(ENDPOINTS) as OnchainKey[]).filter(key => {
      if (cache.values[key] && cache.values[key].day === today) {
        return false
      }

      const delay = /429/.test(cache.errors[key] || '')
        ? LIMIT_RETRY_DELAY
        : ERROR_RETRY_DELAY

      return retry || !cache.failedAt[key] || now - cache.failedAt[key] >= delay
    })

    if (keys.length) {
      await Promise.all(keys.map(key => this.fetchValue(key, cache, today)))
      this.writeCache(cache)

      // the charts already showing BTC (a retry from Settings > Status)
      const values = this.toValues(cache)

      for (const listener of this.listeners) {
        listener(values)
      }
    }

    return this.toValues(cache)
  }

  private async fetchValue(key: OnchainKey, cache: Cache, today: string) {
    const url = `${ONCHAIN_API}/${ENDPOINTS[key]}/last`
    let json: any = null
    let error: string

    try {
      const response = await fetch(url, { cache: 'no-store' })
      json = await response.json().catch(() => null)

      if (!response.ok) {
        error =
          'HTTP ' +
          response.status +
          (json && json.error && json.error.message
            ? ': ' + json.error.message
            : '')
      }
    } catch (fetchError) {
      // over the limit the API answers without CORS headers: the browser
      // only sees a network error (the console shows the 429)
      error = 'Network or CORS error (' + fetchError.message + ')'
    }

    const value = !error && parseValue(key, json)

    if (value) {
      cache.values[key] = { day: today, value, date: json.d }
      delete cache.failedAt[key]
      delete cache.errors[key]
      return
    }

    error = error || 'No value in ' + JSON.stringify(json).slice(0, 200)

    console.warn(`[bitcoin-data] ${url} failed: ${error}`)

    // the day's values stay until new ones come (yesterday's are close)
    cache.failedAt[key] = Date.now()
    cache.errors[key] = error
  }

  // Settings > Status, without calling the API (15 calls a day)
  getStatus(): { state: 'up' | 'down'; label: string } {
    const cache = this.readCache()
    const today = getDay()
    const values = Object.values(cache.values)
    const errors = Object.values(cache.errors)
    const failed = errors.length > 0
    const reason = failed
      ? /429/.test(errors[0])
        ? 'Limit reached (429)'
        : /CORS|Network/.test(errors[0])
          ? 'Network error (blocked, offline or limit)'
          : errors[0].slice(0, 60)
      : ''

    if (!values.length) {
      return {
        state: 'down',
        label: failed ? reason : 'Not asked yet'
      }
    }

    const fresh = values.every(value => value.day === today)
    const date = values[0].date

    return {
      state: fresh && !failed ? 'up' : 'down',
      label:
        (fresh ? 'Fetched today' : 'Fetched ' + values[0].day) +
        (date ? ` · data of ${date}` : '') +
        (failed ? ' · ' + reason : '')
    }
  }
}

export default new OnchainService()
