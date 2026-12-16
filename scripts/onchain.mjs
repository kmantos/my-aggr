/**
 * BTC realized price and balanced price for the chart stripe, from
 * bitcoin-data.com (free API, no key: 10 calls an hour, 15 a day). Run every
 * 5 minutes with the liquidations (.github/workflows/liquidations.yml) but it
 * only calls the API when its values are from a previous day (UTC), and at
 * most once an hour per value after a failure: about 2 calls a day. Read by
 * the site (src/services/onchainService.ts), never calling the API itself.
 *
 * node scripts/onchain.mjs <folder>
 *
 * <folder>/onchain.json:
 *   { updated, values: { realizedPrice: { value, date, day } }, errors: {},
 *     tries: {} }
 *   date: day of the data (the free API is a few days behind), day: UTC day
 *   it was fetched on, tries: last failed call (ms)
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const API_URL = 'https://bitcoin-data.com/v1'
const FOLDER = process.argv[2] || 'data'
const FILE = join(FOLDER, 'onchain.json')
const RETRY_DELAY = 60 * 60 * 1000
const ENDPOINTS = {
  realizedPrice: 'realized-price',
  balancedPrice: 'balanced-price'
}

function read() {
  try {
    return JSON.parse(readFileSync(FILE, 'utf8'))
  } catch (error) {
    return {}
  }
}

// { d, unixTs, realizedPrice } (or balancedPrice): the number that isn't
// the timestamp
function parseValue(key, json) {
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

const data = read()
const values = data.values || {}
const errors = data.errors || {}
const tries = data.tries || {}
const today = new Date().toISOString().slice(0, 10)
const now = Date.now()
let changed = false

for (const key in ENDPOINTS) {
  if (
    (values[key] && values[key].day === today) ||
    (tries[key] && now - tries[key] < RETRY_DELAY)
  ) {
    continue
  }

  changed = true

  try {
    const response = await fetch(`${API_URL}/${ENDPOINTS[key]}/last`)
    const json = await response.json().catch(() => null)
    const value = response.ok && parseValue(key, json)

    if (!value) {
      throw new Error(
        `HTTP ${response.status} ${JSON.stringify(json).slice(0, 200)}`
      )
    }

    values[key] = { value, date: json.d, day: today }
    delete errors[key]
    delete tries[key]
    console.log(`${key}: ${value} (${json.d})`)
  } catch (error) {
    // the last values stay until new ones come
    errors[key] = error.message
    tries[key] = now
    console.log(`::warning::${key}: ${error.message}`)
  }
}

if (changed) {
  mkdirSync(FOLDER, { recursive: true })
  writeFileSync(
    FILE,
    JSON.stringify({ updated: Math.round(now / 1000), values, errors, tries })
  )
}
