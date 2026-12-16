/**
 * BTC realized price and balanced price for the chart stripe. The GitHub job
 * (scripts/onchain.mjs, with the liquidations) asks bitcoin-data.com once a
 * day and publishes onchain.json next to the liquidations: browsers only read
 * that file, never the API (its free limit is shared by everyone on the same
 * connection). The file is kept in this browser for the day (local time):
 * every app load reads the saved values and only reads the file again after
 * the day changed, or every 30 minutes while the job hasn't got today's
 * values yet.
 */

export type OnchainKey = 'realizedPrice' | 'balancedPrice'

export interface OnchainValues {
  realizedPrice?: number
  balancedPrice?: number
}

interface PublishedValue {
  value: number
  // day of the data (the free API is a few days behind)
  date?: string
  // UTC day the job fetched it on
  day?: string
}

interface Published {
  // unix seconds
  updated?: number
  values?: { [key in OnchainKey]?: PublishedValue }
  errors?: { [key in OnchainKey]?: string }
}

interface Cache {
  // local day the file was read on (YYYY-MM-DD)
  day: string
  // ms
  readAt: number
  file: Published
  // the file couldn't be read
  error?: string
}

const BASE_URL = import.meta.env.VITE_APP_LIQUIDATIONS_URL
const STORAGE_KEY = 'btcOnchainFile'
const KEYS: OnchainKey[] = ['realizedPrice', 'balancedPrice']
// the job hasn't got today's values yet / the file couldn't be read
const REREAD_DELAY = 30 * 60 * 1000

function getLocalDay(time = Date.now()) {
  const date = new Date(time)

  return (
    date.getFullYear() +
    '-' +
    String(date.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(date.getDate()).padStart(2, '0')
  )
}

function getUtcDay() {
  return new Date().toISOString().slice(0, 10)
}

class OnchainService {
  private pending: Promise<OnchainValues>
  // no storage (private window): kept until the page reloads
  private memory: Cache
  private listeners: ((values: OnchainValues) => void)[] = []

  get isEnabled() {
    return !!BASE_URL
  }

  // new values read (a retry): returns the unsubscribe
  onChange(listener: (values: OnchainValues) => void) {
    this.listeners.push(listener)

    return () => {
      this.listeners = this.listeners.filter(other => other !== listener)
    }
  }

  private readCache(): Cache {
    try {
      const cache = JSON.parse(localStorage.getItem(STORAGE_KEY))

      if (cache && cache.file) {
        return cache
      }
    } catch (error) {
      // no storage
    }

    return this.memory || null
  }

  private writeCache(cache: Cache) {
    this.memory = cache

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
      // the browser-side cache of the first version
      localStorage.removeItem('btcOnchain')
    } catch (error) {
      // no storage
    }
  }

  private toValues(cache: Cache): OnchainValues {
    const values: OnchainValues = {}
    const published = (cache && cache.file.values) || {}

    for (const key of KEYS) {
      if (published[key] && published[key].value > 0) {
        values[key] = published[key].value
      }
    }

    return values
  }

  // the saved file is good for today
  private isFresh(cache: Cache) {
    if (!cache || cache.day !== getLocalDay()) {
      return false
    }

    const published = cache.file.values || {}
    const complete = KEYS.every(
      key => published[key] && published[key].day === getUtcDay()
    )

    // nothing yet (the file wasn't published or couldn't be read): read
    // again on every load (a small file on GitHub, no limit to save)
    const some = KEYS.some(key => published[key])

    return complete || (some && Date.now() - cache.readAt < REREAD_DELAY)
  }

  // today's values: the saved ones, else the file read again (once for every
  // chart). retry: Settings > Status "Check" reads the file right away
  get(retry = false): Promise<OnchainValues> {
    if (!this.pending) {
      this.pending = this.load(retry).finally(() => (this.pending = null))
    }

    return this.pending
  }

  private async load(retry: boolean) {
    const cache = this.readCache()

    if (!BASE_URL || (!retry && this.isFresh(cache))) {
      return this.toValues(cache)
    }

    const url = BASE_URL + 'onchain.json'
    let next: Cache

    try {
      const response = await fetch(url, { cache: 'no-store' })

      if (!response.ok) {
        throw new Error('HTTP ' + response.status)
      }

      next = {
        day: getLocalDay(),
        readAt: Date.now(),
        file: await response.json()
      }
    } catch (error) {
      console.warn(`[onchain] ${url} couldn't be read: ${error.message}`)

      // the last values stay until new ones come
      next = {
        day: getLocalDay(),
        readAt: Date.now(),
        file: cache ? cache.file : {},
        error: error.message
      }
    }

    this.writeCache(next)

    const values = this.toValues(next)

    for (const listener of this.listeners) {
      listener(values)
    }

    return values
  }

  // Settings > Status (the saved file, no request)
  getStatus(): { state: 'up' | 'down'; label: string } {
    const cache = this.readCache()

    if (!BASE_URL) {
      return { state: 'down', label: 'Not set' }
    }

    if (!cache) {
      return { state: 'down', label: 'Not read yet' }
    }

    const published = cache.file.values || {}
    const errors = Object.values(cache.file.errors || {})
    const values = KEYS.map(key => published[key]).filter(Boolean)

    if (cache.error && !values.length) {
      return {
        state: 'down',
        label: "Can't read the file (" + cache.error + ')'
      }
    }

    if (!values.length) {
      return {
        state: 'down',
        label: errors.length
          ? 'Not fetched yet: ' + String(errors[0]).slice(0, 60)
          : 'Not fetched yet'
      }
    }

    const today = values.every(value => value.day === getUtcDay())

    return {
      state: today && !cache.error ? 'up' : 'down',
      label:
        (today ? 'Fetched today' : 'Fetched ' + values[0].day) +
        // non-breaking hyphens: the date stays on one line
        (values[0].date
          ? `\nData of ${values[0].date.replace(/-/g, '\u2011')}`
          : '') +
        (!today && errors.length ? ' · retrying hourly (limit)' : '')
    }
  }
}

export default new OnchainService()
