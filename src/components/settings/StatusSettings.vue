<template>
  <div class="status-settings">
    <section class="settings-section">
      <div class="settings-section__title">Exchanges</div>
      <div v-if="btcAverage" class="status-settings__average">
        <small>
          Bitcoin average
          <i
            class="icon-info ml4"
            title="Average of the last price of every BTC market on screen (markets more than 1% away from the others are left out, as in the chart price). Diff: each market vs this average, orange from 0.5%, red from 1%."
            v-tippy
          ></i>
        </small>
        <b class="status-settings__number">{{ formatUsd(btcAverage.price) }}</b>
        <small class="status-settings__number">
          {{ btcAverage.count }} markets
        </small>
      </div>
      <table class="table status-settings__table -exchanges">
        <thead>
          <tr>
            <th>Exchange</th>
            <th>Status</th>
            <th class="text-right">
              <span class="status-settings__long">Markets</span>
              <span class="status-settings__short">Mkts</span>
            </th>
            <th class="text-right">
              <span class="status-settings__long">Trades/s</span>
              <span class="status-settings__short">T/s</span>
            </th>
            <th class="text-right">Last</th>
            <th class="text-right">Diff</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="row of exchangeRows">
          <tr :key="row.id">
            <td>
              <span class="status-settings__exchange">
                <img v-if="logos[row.id]" :src="logos[row.id]" alt="" />
                {{ row.name }}
              </span>
            </td>
            <td :title="stateLabels[row.state]">
              <span
                class="status-settings__dot"
                :class="'-' + row.state"
              ></span>
              <span class="status-settings__state">{{
                stateLabels[row.state]
              }}</span>
            </td>
            <td class="text-right">{{ row.connected }}/{{ row.expected }}</td>
            <td class="text-right">{{ row.rate }}</td>
            <td class="text-right">{{ row.lastTrade }}</td>
            <td></td>
          </tr>
          <tr
            v-for="market of btcRows[row.id] || []"
            :key="market.id"
            class="status-settings__market"
          >
            <td :title="market.id">{{ market.label }}</td>
            <td colspan="4" class="text-right">
              {{ formatUsd(market.price) }}
            </td>
            <td
              class="text-right"
              :class="
                market.level && 'status-settings__diff -' + market.level
              "
            >
              {{ formatDiff(market.diff) }}
            </td>
          </tr>
          </template>
          <tr v-if="!exchangeRows.length">
            <td colspan="6" class="text-color-50">No market on screen</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="settings-section">
      <div class="settings-section__header">
        <div class="settings-section__title mb0">Outside services</div>
        <button
          type="button"
          class="btn -text -small"
          :disabled="checking"
          @click="checkServices"
        >
          <i class="icon-refresh mr4"></i> Check
        </button>
      </div>
      <table class="table status-settings__table -services">
        <tbody>
          <tr v-for="service of services" :key="service.id">
            <td>
              {{ service.name }}
              <small class="status-settings__role">{{ service.role }}</small>
            </td>
            <td class="text-right">
              <span
                class="status-settings__dot"
                :class="'-' + service.state"
              ></span>
              {{ service.label.split('\n')[0] }}
              <small
                v-if="service.label.indexOf('\n') !== -1"
                class="status-settings__sublabel"
                >{{ service.label.split('\n').slice(1).join(' ') }}</small
              >
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="settings-section">
      <div class="settings-section__title">This device</div>
      <!-- one row of values, wrapping on narrow screens -->
      <div class="status-settings__device">
        <div>
          <small>Window</small>
          <span class="status-settings__number">
            {{ screenInfo.window }} @{{ screenInfo.dpr }}x
          </span>
        </div>
        <div>
          <small>Screen</small>
          <span class="status-settings__number">{{ screenInfo.screen }}</span>
        </div>
        <div>
          <small>Car browser</small>
          <span>{{ screenInfo.car ? 'yes' : 'no' }}</span>
        </div>
        <div>
          <small>Notifications</small>
          <span>
            <span
              class="status-settings__dot"
              :class="'-' + notificationState"
            ></span>
            {{ notificationLabel }}
            <button
              v-if="notificationPermission === 'default'"
              type="button"
              class="btn -small ml4"
              @click="allowNotifications"
            >
              Allow
            </button>
            <button
              v-else-if="notificationPermission === 'granted'"
              type="button"
              class="btn -text -small ml4"
              @click="testAlert"
            >
              Test
            </button>
          </span>
        </div>
        <div>
          <small>Sound</small>
          <span>
            <span
              class="status-settings__dot"
              :class="'-' + (soundState === 'running' ? 'up' : 'down')"
            ></span>
            {{ soundLabel }}
          </span>
        </div>
      </div>
      <p v-if="testResult" class="status-settings__hint text-color-50">
        {{ testResult }}
      </p>
      <p class="status-settings__agent">{{ screenInfo.agent }}</p>
    </section>
  </div>
</template>

<script lang="ts">
import { Component, Vue } from 'vue-property-decorator'
import aggregatorService from '@/services/aggregatorService'
import alertService from '@/services/alertService'
import audioService from '@/services/audioService'
import liquidationsService from '@/services/liquidationsService'
import onchainService from '@/services/onchainService'
import { getExchangeName, parseMarket } from '@/services/productsService'
import logos from '@/assets/exchanges'
import { Trade } from '@/types/types'
import { IS_CAR_BROWSER } from '@/utils/constants'

type ServiceState = 'checking' | 'up' | 'down'

interface Service {
  id: string
  name: string
  role: string
  url: string
  state: ServiceState
  label: string
}

const RATE_WINDOW = 10000

/**
 * Settings > Status: exchange connections, live trades rate and the outside
 * services the site uses
 */
@Component({
  name: 'StatusSettings'
})
export default class StatusSettings extends Vue {
  logos = logos
  connectedMarkets: string[] = []
  // last price of every market (tickers)
  prices: { [market: string]: number } = {}
  // trades timestamps per exchange (last 10s) and last trade time
  tradesTimes: { [exchange: string]: number[] } = {}
  lastTrades: { [exchange: string]: number } = {}
  now = Date.now()
  checking = false
  // the first check runs on opening, later ones from the Check button
  checkedOnce = false
  screenInfo = this.getScreenInfo()
  notificationPermission = this.getNotificationPermission()
  // after a test: where to look when Chrome's notification didn't show
  testResult = ''
  soundState = audioService.context ? audioService.context.state : 'closed'

  stateLabels = {
    up: 'Connected',
    partial: 'Partly connected',
    down: 'Disconnected'
  }

  services: Service[] = [
    {
      id: 'relay',
      name: 'Market lists relay',
      role: import.meta.env.VITE_APP_PROXY_URL || 'not set',
      // the relay only serves the exchanges' market lists: one of them
      // (headers only)
      url: import.meta.env.VITE_APP_PROXY_URL
        ? import.meta.env.VITE_APP_PROXY_URL +
          'https://www.bitstamp.net/api/v2/trading-pairs-info/'
        : null,
      state: 'checking',
      label: ''
    },
    {
      id: 'binance-spot',
      name: 'Binance spot',
      role: 'https://data-api.binance.vision/',
      url: 'https://data-api.binance.vision/api/v3/ping',
      state: 'checking',
      label: ''
    },
    {
      id: 'binance-futures',
      name: 'Binance futures',
      role: 'https://fapi.binance.com/',
      url: 'https://fapi.binance.com/fapi/v1/ping',
      state: 'checking',
      label: ''
    },
    {
      id: 'coingecko',
      name: 'CoinGecko',
      role: 'https://api.coingecko.com/',
      url: 'https://api.coingecko.com/api/v3/ping',
      state: 'checking',
      label: ''
    },
    {
      id: 'liquidations',
      name: 'Past liquidations',
      role: 'coinalyze.net, via GitHub every 5 min',
      url: liquidationsService.isEnabled ? 'status.json' : null,
      state: 'checking',
      label: ''
    },
    {
      id: 'onchain',
      name: 'Bitcoin data',
      role: 'bitcoin-data.com, via GitHub once a day',
      url: onchainService.isEnabled ? 'onchain.json' : null,
      state: 'checking',
      label: ''
    }
  ]

  private refreshInterval: number

  get exchangeRows() {
    const expected: { [exchange: string]: number } = {}
    const connected: { [exchange: string]: number } = {}

    for (const market in this.$store.state.panes.marketsListeners) {
      const [exchange] = parseMarket(market)
      expected[exchange] = (expected[exchange] || 0) + 1
    }

    for (const market of this.connectedMarkets) {
      const [exchange] = parseMarket(market)
      connected[exchange] = (connected[exchange] || 0) + 1
    }

    return Object.keys(expected)
      .sort()
      .map(id => {
        const count = connected[id] || 0
        const times = (this.tradesTimes[id] || []).filter(
          time => this.now - time < RATE_WINDOW
        )
        const last = this.lastTrades[id]

        return {
          id,
          name: getExchangeName(id),
          expected: expected[id],
          connected: count,
          state: !count ? 'down' : count < expected[id] ? 'partial' : 'up',
          rate: (times.length / (RATE_WINDOW / 1000)).toFixed(1),
          lastTrade: last ? this.ago(last) : '–'
        }
      })
  }

  // BTC markets on screen with a price
  get btcMarkets() {
    const listeners = this.$store.state.panes.marketsListeners

    return Object.keys(listeners).filter(
      market => listeners[market].base === 'BTC' && this.prices[market] > 0
    )
  }

  // same rule as the chart price: average, without the markets more than
  // 1% away from the median
  get btcAverage() {
    const prices = this.btcMarkets.map(market => this.prices[market])

    if (!prices.length) {
      return null
    }

    const sorted = prices.slice().sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    const kept =
      prices.length < 3
        ? prices
        : prices.filter(price => Math.abs(price - median) / median <= 0.01)
    const list = kept.length ? kept : prices

    return {
      price: list.reduce((sum, price) => sum + price, 0) / list.length,
      count: list.length
    }
  }

  // per exchange: its BTC markets, price and difference to the average
  get btcRows() {
    const average = this.btcAverage
    const listeners = this.$store.state.panes.marketsListeners
    const rows: { [exchange: string]: any[] } = {}

    if (!average) {
      return rows
    }

    for (const market of this.btcMarkets.slice().sort()) {
      const [exchange, pair] = parseMarket(market)
      const price = this.prices[market]
      const diff = ((price - average.price) / average.price) * 100
      const type = listeners[market].type

      if (!rows[exchange]) {
        rows[exchange] = []
      }

      rows[exchange].push({
        id: market,
        label: pair + (type && type !== 'spot' ? ' · ' + type : ''),
        price,
        diff,
        level:
          Math.abs(diff) >= 1 ? 'high' : Math.abs(diff) >= 0.5 ? 'medium' : null
      })
    }

    return rows
  }

  // +0.12% / -0.12% / 0.00%
  formatDiff(diff: number) {
    const text = Math.abs(diff).toFixed(2)

    if (+text === 0) {
      return '0.00%'
    }

    return (diff > 0 ? '+' : '-') + text + '%'
  }

  formatUsd(price: number) {
    return price.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })
  }

  get notificationState() {
    return this.notificationPermission === 'granted'
      ? 'up'
      : this.notificationPermission === 'default'
        ? 'partial'
        : 'down'
  }

  get notificationLabel() {
    return (
      {
        granted: 'Allowed',
        default: 'Not asked',
        denied: 'Blocked',
        unsupported: 'Not supported'
      }[this.notificationPermission] || this.notificationPermission
    )
  }

  get soundLabel() {
    if (!this.$store.state.settings.useAudio) {
      return 'Off (volume 0)'
    }

    return this.soundState === 'running'
      ? 'On'
      : 'Blocked until you click the page'
  }

  getNotificationPermission() {
    return 'Notification' in window ? Notification.permission : 'unsupported'
  }

  async allowNotifications() {
    await alertService.requestNotificationPermission()
    this.notificationPermission = this.getNotificationPermission()
  }

  // sample alert: pop up, sound and Chrome notification
  async testAlert() {
    const shown = await alertService.testAlert()

    this.testResult = shown
      ? "Chrome notification sent. Not on screen? Turn on notifications for Chrome in the computer's settings (Windows: Notifications, Focus assist / Do not disturb off; Mac: System Settings › Notifications › Google Chrome)"
      : "Chrome refused the notification: check this site's notification permission (lock icon in the address bar)"
  }

  getScreenInfo() {
    return {
      window: `${window.innerWidth}×${window.innerHeight}`,
      dpr: Math.round((window.devicePixelRatio || 1) * 100) / 100,
      screen: `${window.screen.width}×${window.screen.height}`,
      car: IS_CAR_BROWSER,
      agent: navigator.userAgent
    }
  }

  onWindowResize() {
    this.screenInfo = this.getScreenInfo()
  }

  created() {
    window.addEventListener('resize', this.onWindowResize)
    aggregatorService.on('trades', this.onTrades)
    this.refreshConnections()
    this.refreshInterval = window.setInterval(() => {
      this.now = Date.now()
      this.notificationPermission = this.getNotificationPermission()
      this.soundState = audioService.context
        ? audioService.context.state
        : 'closed'
      this.refreshConnections()
    }, 1000)
    this.checkServices()
  }

  beforeDestroy() {
    window.removeEventListener('resize', this.onWindowResize)
    aggregatorService.off('trades', this.onTrades)
    clearInterval(this.refreshInterval)
  }

  onTrades(trades: Trade[]) {
    const now = Date.now()

    for (const trade of trades) {
      if (!this.tradesTimes[trade.exchange]) {
        this.$set(this.tradesTimes, trade.exchange, [])
      }

      const times = this.tradesTimes[trade.exchange]
      times.push(now)

      while (times.length && now - times[0] > RATE_WINDOW) {
        times.shift()
      }

      this.$set(this.lastTrades, trade.exchange, now)
    }
  }

  async refreshConnections() {
    const tickers = await aggregatorService.getAllTickers()

    this.connectedMarkets = Object.keys(tickers || {})

    const prices = {}

    for (const market in tickers || {}) {
      if (tickers[market] && tickers[market].price) {
        prices[market] = tickers[market].price
      }
    }

    this.prices = prices
  }

  ago(time: number) {
    const seconds = Math.max(0, Math.round((this.now - time) / 1000))

    if (seconds < 60) {
      return seconds + 's'
    }

    return Math.round(seconds / 60) + 'm'
  }

  // published data age (late when the GitHub job stops)
  async checkLiquidations(): Promise<{ state: ServiceState; label: string }> {
    const updated = await liquidationsService.getUpdated()

    if (!updated) {
      return { state: 'down', label: 'Unavailable' }
    }

    return {
      state: Date.now() / 1000 - updated < 20 * 60 ? 'up' : 'down',
      label: 'Updated ' + this.ago(updated * 1000) + ' ago'
    }
  }

  // reachability only (opaque requests: no data is read)
  async checkServices() {
    this.checking = true

    await Promise.all(
      this.services.map(async service => {
        if (!service.url) {
          service.state = 'down'
          service.label = 'Not set'
          return
        }

        service.state = 'checking'
        service.label = 'Checking…'

        // published data: its age
        if (service.id === 'liquidations') {
          Object.assign(service, await this.checkLiquidations())
          return
        }

        // 15 calls a day for free: the last daily fetch, not a new call
        if (service.id === 'onchain') {
          // Check after a failure: asked again (Status opening: not)
          if (this.checkedOnce) {
            await onchainService.get(true)
          }

          Object.assign(service, onchainService.getStatus())
          return
        }

        const start = performance.now()
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 8000)

        try {
          // the relay: read (it answers with CORS headers only when it
          // serves the request)
          const relay = service.id === 'relay'
          const response = await fetch(service.url, {
            mode: relay ? 'cors' : 'no-cors',
            method: relay ? 'HEAD' : 'GET',
            cache: 'no-store',
            signal: controller.signal
          })

          if (relay && !response.ok) {
            throw new Error('HTTP ' + response.status)
          }

          service.state = 'up'
          service.label = `OK · ${Math.round(performance.now() - start)} ms`
        } catch (error) {
          service.state = 'down'
          service.label =
            service.id === 'relay' ? 'Refuses this site' : 'Unreachable'
        } finally {
          clearTimeout(timeout)
        }
      })
    )

    this.checking = false
    this.checkedOnce = true
  }
}
</script>

<style lang="scss" scoped>
.status-settings {
  &__table {
    width: 100%;
    font-size: var(--text-sm);

    th {
      font-weight: 500;
      color: var(--theme-color-50);
      text-align: left;
    }

    td,
    th {
      padding: var(--space-1) var(--space-2) var(--space-1) 0;
      white-space: nowrap;
    }

    // long roles and states wrap inside the card
    &.-services td {
      white-space: normal;
      overflow-wrap: break-word;
      vertical-align: top;
    }

    &.-services td:last-child {
      width: 45%;
      padding-right: 0;
    }

    &.-exchanges td:first-child {
      max-width: 9rem;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    // phones: smaller, narrower name column, tighter cells
    @media screen and (max-width: 579px) {
      &.-exchanges {
        font-size: var(--text-xs);

        td,
        th {
          padding-right: var(--space-1);
        }

        td:first-child {
          max-width: 6.5rem;
        }

        td:last-child,
        th:last-child {
          padding-right: 0;
        }
      }
    }

    td.text-right,
    th.text-right {
      text-align: right;
      font-family: var(--font-numbers);
    }
  }

  &__number {
    font-family: var(--font-numbers);
  }

  // after a notification test
  &__hint {
    margin: var(--space-2) 0 0;
    font-size: var(--text-xs);
  }

  &__average {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    margin-bottom: var(--space-3);

    small {
      color: var(--theme-color-50);
      font-size: var(--text-xs);
    }

    b {
      font-size: 1.25em;
    }
  }

  // BTC markets under their exchange
  &__market td {
    color: var(--theme-color-75, var(--theme-color-50));
    font-size: 0.9em;
  }

  &__market td:first-child {
    padding-left: 1.5rem;
  }

  &__diff {
    &.-medium {
      color: #fbc02d !important;
    }

    &.-high {
      color: rgb(255, 123, 120) !important;
    }
  }

  &__device {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3) var(--space-4);
    font-size: var(--text-sm);

    > div {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      min-width: 0;
    }

    small {
      color: var(--theme-color-50);
      font-size: var(--text-xs);
    }

    > div > span {
      display: inline-flex;
      align-items: center;
      white-space: nowrap;
    }
  }

  &__agent {
    margin: var(--space-3) 0 0;
    color: var(--theme-color-50);
    font-size: var(--text-xs);
    word-break: break-all;
    user-select: text;
    white-space: normal !important;
  }

  // second line of a state (after \n): data of ...
  &__sublabel {
    display: block;
    margin-top: 0.15rem;
    color: var(--theme-color-50);
    font-size: 0.75em;
  }

  &__role {
    display: block;
    color: var(--theme-color-50);
  }

  &__exchange {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);

    img {
      width: 1rem;
      height: 1rem;
    }
  }

  &__short {
    display: none;
  }

  @media screen and (max-width: 579px) {
    &__long {
      display: none;
    }

    &__short {
      display: inline;
    }
  }

  // phones: the colored dot alone tells the state
  &__state {
    @media screen and (max-width: 579px) {
      display: none;
    }
  }

  &__dot {
    display: inline-block;
    width: 0.5rem;
    height: 0.5rem;
    margin-right: var(--space-1);
    border-radius: 50%;
    background-color: var(--theme-color-o20);

    &.-up {
      background-color: rgb(79, 209, 197);
    }

    &.-partial,
    &.-checking {
      background-color: #fbc02d;
    }

    &.-down {
      background-color: rgb(255, 123, 120);
    }
  }
}
</style>
