import store from '@/store'
import aggregatorService from './aggregatorService'
import dialogService from './dialogService'
import audioService from './audioService'
import { formatMarketPrice, stripStablePair } from './productsService'
import workspacesService from './workspacesService'
import { ALERT_HIT_DURATION } from '@/utils/constants'
import MissedAlertsDialog from '@/components/alerts/MissedAlertsDialog.vue'

// site icon in browser notifications
const NOTIFICATION_ICON =
  import.meta.env.BASE_URL + 'android-chrome-192x192.png'

// markets further than this from the median are ignored (as on the chart)
const OUTLIER_DEVIATION = 0.01

// last time the site was open (to check the alerts hit while away)
const LAST_SEEN_KEY = 'alertsLastSeen'

// candles used to check the time away: the smallest interval that covers it
// in one request (Binance: at most 1000 candles)
const AWAY_INTERVALS: [number, string][] = [
  [60, '1m'],
  [300, '5m'],
  [900, '15m'],
  [3600, '1h'],
  [14400, '4h'],
  [86400, '1d']
]
const AWAY_SOURCES = [
  'https://data-api.binance.vision/api/v3/klines',
  'https://fapi.binance.com/fapi/v1/klines'
]

export interface MarketAlerts {
  market: string
  alerts: MarketAlert[]
}

export interface MarketAlert {
  price: number
  market: string
  message?: string
  active?: boolean
  timestamp?: number
  triggered?: boolean
  // when it was triggered (ms)
  triggeredAt?: number
  // its toast was closed: no more hit effects on the chart
  hitDismissed?: boolean
  // true: triggers when the price goes up to it, false: down to it
  above?: boolean
}

export interface AlertEvent {
  type: AlertEventType
  price: number
  market: string
  message?: string
  timestamp?: number
  newPrice?: number
}

export enum AlertEventType {
  CREATED,
  ACTIVATED,
  DELETED,
  STATUS,
  DEACTIVATED,
  TRIGGERED,
  UPDATED,
  // toast closed: the line shatters now
  DISMISSED
}

class AlertService {
  alerts: { [market: string]: MarketAlert[] } = {}

  // last price of every listened market (from the aggregator tickers)
  private prices: { [market: string]: number } = {}
  // coin price at the previous check, to catch the level being crossed
  private lastPrices: { [coin: string]: number } = {}
  private allAlertsLoaded: Promise<void>

  formatPrice(price) {
    return +price.toFixed(8)
  }

  /**
   * Query database alerts for given markets
   * @param market
   * @returns
   */
  async getAlerts(market) {
    // one shared list per market: wait for the initial load instead of
    // reading a second copy
    if (this.allAlertsLoaded) {
      await this.allAlertsLoaded
    }

    if (this.alerts[market]) {
      return this.alerts[market]
    }

    const alerts = (await workspacesService.getAlerts(market)) || []

    if (!this.alerts[market]) {
      this.alerts[market] = alerts
    }

    return this.alerts[market]
  }

  async getAlert(market, price) {
    if (!this.alerts[market]) {
      await this.getAlerts(market)
    }

    const alert = this.alerts[market].find(alert => alert.price === price)

    return alert
  }

  /**
   * Alerts are checked by the page itself (no server): every saved alert is
   * loaded and compared with the live prices of the markets on screen.
   * Called once the database is ready.
   */
  start() {
    if (this.allAlertsLoaded) {
      return
    }

    this.allAlertsLoaded = workspacesService.db
      .getAll('alerts')
      .then((rows: MarketAlerts[]) => {
        for (const row of rows) {
          if (!this.alerts[row.market]) {
            // the side is learned again from the first live price (older
            // versions could save the wrong side)
            for (const alert of row.alerts) {
              if (!alert.triggered) {
                delete alert.above
              }
            }

            this.alerts[row.market] = row.alerts
          }
        }
      })
      .catch(error => console.error('[alertService] load', error))

    aggregatorService.on('tickers', this.onTickers.bind(this))

    const lastSeen = this.getLastSeen()
    this.trackLastSeen()

    this.allAlertsLoaded
      .then(() => this.checkAlertsHitWhileAway(lastSeen))
      .catch(error => console.error('[alertService] away check', error))
  }

  getLastSeen(): number {
    try {
      return +localStorage.getItem(LAST_SEEN_KEY) || 0
    } catch (error) {
      return 0
    }
  }

  // saved regularly while the site is open, and when it is left
  trackLastSeen() {
    const save = () => {
      try {
        localStorage.setItem(LAST_SEEN_KEY, String(Date.now()))
      } catch (error) {
        // private mode: no check on next visit
      }
    }

    save()
    setInterval(save, 15000)
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', save)
  }

  /**
   * Alerts whose price was reached while the site was closed: the candles of
   * the time away (Binance) tell if the price went through the level. Those
   * alerts are removed and listed in a dialog.
   */
  async checkAlertsHitWhileAway(since: number) {
    const now = Date.now()

    // first visit, or the live check covered it
    if (!since || now - since < 60000) {
      return
    }

    const hits: { alert: MarketAlert; time: number }[] = []

    for (const coin in this.alerts) {
      const pending = this.alerts[coin].filter(alert => !alert.triggered)

      if (!pending.length) {
        continue
      }

      const candles = await this.fetchAwayCandles(coin, since, now)

      if (!candles) {
        continue
      }

      for (const alert of pending) {
        // only candles that end after the alert was placed
        const created = (alert.timestamp || 0) * 1000
        const candle = candles.find(
          ([, high, low, end]) =>
            end > created && low <= alert.price && high >= alert.price
        )

        if (candle) {
          hits.push({ alert, time: candle[0] })
        }
      }
    }

    if (!hits.length) {
      return
    }

    for (const { alert, time } of hits) {
      await this.markTriggered(alert, time)
    }

    await this.waitForBoot()

    dialogService.open(MissedAlertsDialog, {
      hits: hits.sort((a, b) => a.time - b.time)
    })
  }

  // [open time, high, low, close time] candles of a coin (BTCUSD -> BTCUSDT)
  async fetchAwayCandles(
    coin: string,
    from: number,
    to: number
  ): Promise<[number, number, number, number][]> {
    if (!/USD$/.test(coin)) {
      return null
    }

    const symbol = coin.replace(/USD$/, 'USDT')
    const seconds = (to - from) / 1000
    const [interval, name] =
      AWAY_INTERVALS.find(([interval]) => seconds / interval <= 1000) ||
      AWAY_INTERVALS[AWAY_INTERVALS.length - 1]

    // the candle containing "from" (the price then was already checked live)
    const start = Math.floor(from / 1000 / interval) * interval * 1000

    for (const url of AWAY_SOURCES) {
      try {
        const response = await fetch(
          `${url}?symbol=${symbol}&interval=${name}&startTime=${start}&endTime=${to}&limit=1000`
        )

        if (!response.ok) {
          continue
        }

        const rows = await response.json()

        if (Array.isArray(rows) && rows.length) {
          return rows.map(row => [row[0], +row[2], +row[3], row[6]])
        }
      } catch (error) {
        console.debug('[alertService] away candles', url, error)
      }
    }

    return null
  }

  async waitForBoot() {
    for (let i = 0; i < 60 && !store.state.app.isBooted; i++) {
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }

  /**
   * coin price used by alerts: average of the listened markets of that coin
   * (ex: BTCUSD = every BTC/USD, USDT, USDC market on screen)
   */
  getCoinPrice(coin: string) {
    const listeners = store.state.panes.marketsListeners
    const prices: number[] = []

    for (const market in this.prices) {
      if (
        listeners[market] &&
        stripStablePair(listeners[market].local) === coin
      ) {
        prices.push(this.prices[market])
      }
    }

    if (!prices.length) {
      return null
    }

    // same rule as the chart price: with 3+ markets, ignore the ones more
    // than 1% away from the median (stale or broken feeds)
    if (prices.length >= 3) {
      const sorted = prices.slice().sort((a, b) => a - b)
      const middle = Math.floor(sorted.length / 2)
      const median =
        sorted.length % 2
          ? sorted[middle]
          : (sorted[middle - 1] + sorted[middle]) / 2

      const kept = prices.filter(
        price => Math.abs(price - median) / median <= OUTLIER_DEVIATION
      )

      if (kept.length) {
        return kept.reduce((sum, price) => sum + price, 0) / kept.length
      }
    }

    return prices.reduce((sum, price) => sum + price, 0) / prices.length
  }

  onTickers(tickers: { [market: string]: { price: number } }) {
    for (const market in tickers) {
      if (tickers[market].price) {
        this.prices[market] = tickers[market].price
      }
    }

    for (const coin in this.alerts) {
      const pending = this.alerts[coin].filter(alert => !alert.triggered)

      if (!pending.length) {
        continue
      }

      const price = this.getCoinPrice(coin)

      if (!price) {
        continue
      }

      const previous = this.lastPrices[coin]

      for (const alert of pending) {
        // the price reached the level since the last check, from either side
        // (58501 -> 58490 reaches 58500)
        const crossed =
          typeof previous === 'number' &&
          (previous - alert.price) * (price - alert.price) <= 0

        // or it is past the level on the side it was waiting for
        const passed =
          typeof alert.above === 'boolean' &&
          (alert.above ? price >= alert.price : price <= alert.price)

        if (crossed || passed) {
          if (crossed) {
            alert.above = previous < alert.price
          }

          this.triggerAlert(alert, price)
        } else if (typeof alert.above !== 'boolean') {
          alert.above = alert.price > price
        }
      }

      this.lastPrices[coin] = price
    }
  }

  // a triggered alert stays in the Alerts list (as Triggered) but its line
  // leaves the chart
  async markTriggered(alert: MarketAlert, time = Date.now()) {
    alert.triggered = true
    alert.triggeredAt = time
    alert.hitDismissed = false
    alert.active = false

    aggregatorService.emit('alert', {
      price: alert.price,
      market: alert.market,
      type: AlertEventType.TRIGGERED
    })

    await workspacesService.saveAlerts({
      market: alert.market,
      alerts: this.alerts[alert.market]
    })
  }

  // alert toast closed (✕): its line shatters now instead of after 5 minutes
  async dismissHit(market: string, price: number) {
    const alert = (this.alerts[market] || []).find(a => a.price === price)

    if (!alert || !alert.triggered || alert.hitDismissed) {
      return
    }

    alert.hitDismissed = true

    aggregatorService.emit('alert', {
      price,
      market,
      type: AlertEventType.DISMISSED
    })

    await workspacesService.saveAlerts({
      market,
      alerts: this.alerts[market]
    })
  }

  async triggerAlert(alert: MarketAlert, price: number) {
    if (alert.triggered) {
      return
    }

    this.markTriggered(alert)

    const title = `${alert.market} ${alert.above ? '▲' : '▼'} ${formatMarketPrice(
      alert.price,
      alert.market
    )}`
    const body =
      alert.message || `Price is now ${formatMarketPrice(price, alert.market)}`

    // the teal drains from right to left during the alert's 5 minutes on the
    // chart, then it closes (or with its ✕ button)
    const left = alert.triggeredAt + ALERT_HIT_DURATION - Date.now()

    store.dispatch('app/showNotice', {
      id: 'alert-' + alert.market + alert.price,
      title,
      alert: {
        market: alert.market,
        above: alert.above,
        price: formatMarketPrice(alert.price, alert.market),
        // to find the alert again (toast's reactivate button)
        value: alert.price,
        drainStart: left > 0 ? alert.triggeredAt : undefined,
        drainDuration: left > 0 ? ALERT_HIT_DURATION : undefined
      },
      timeout: left > 0 ? left : 0
    })

    this.playSound()

    this.notify(title, body)
  }

  // default sound: two short tones
  async playSound() {
    const context = audioService.context

    if (!context) {
      return
    }

    if (context.state === 'suspended') {
      // browsers block sound until the page was clicked once
      try {
        await context.resume()
      } catch (error) {
        console.debug('[alertService] sound blocked until a click', error)
      }
    }

    // frequency, gain, fade out, delay, fade in, hold, wave, start / end gain
    audioService.play(880, 1, 0.4, 0, 0, 0.1, 'sine', 0.001, 0.001)
    audioService.play(1318.5, 1, 0.5, 0.15, 0, 0.1, 'sine', 0.001, 0.001)
  }

  /**
   * a sample of everything a triggered alert does: the alert pop up in the
   * page, its sound and the Chrome notification
   * @returns whether Chrome accepted the notification
   */
  async testAlert(market = 'BTCUSD', price = 50000) {
    const formatted = formatMarketPrice(price, market)

    store.dispatch('app/showNotice', {
      id: 'alert-test',
      title: `${market} ▲ ${formatted}`,
      // no value: no reactivate button
      alert: { market, above: true, price: formatted },
      timeout: 10000
    })

    this.playSound()

    return this.notify(
      `Test: ${market} ▲ ${formatted}`,
      'Your price alerts will look like this'
    )
  }

  // browser notification (also when the tab is in the background): false
  // when not allowed or Chrome refused it
  async notify(title: string, body: string): Promise<boolean> {
    if (!('Notification' in window) || Notification.permission !== 'granted') {
      return false
    }

    try {
      const registration = await this.getActiveRegistration()

      if (registration) {
        await registration.showNotification(title, {
          body,
          icon: NOTIFICATION_ICON,
          // stays until the user closes or clicks it
          requireInteraction: true,
          data: { url: location.href }
        })
        return true
      }
    } catch (error) {
      console.error(error)
    }

    // no service worker (Android Chrome needs one: this throws there)
    try {
      new Notification(title, {
        body,
        icon: NOTIFICATION_ICON,
        requireInteraction: true
      })
      return true
    } catch (error) {
      console.error('[alertService] notification failed', error)
      return false
    }
  }

  // the service worker once active (2s at most), it shows the notifications
  async getActiveRegistration(): Promise<ServiceWorkerRegistration> {
    if (!('serviceWorker' in navigator)) {
      return null
    }

    const registration = await navigator.serviceWorker.getRegistration()

    if (registration && registration.active) {
      return registration
    }

    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>(resolve => setTimeout(() => resolve(null), 2000))
    ])
  }

  // the browser asks for notifications the first time an alert is created
  async requestNotificationPermission() {
    if (!('Notification' in window)) {
      return
    }

    if (Notification.permission === 'denied') {
      store.dispatch('app/showNotice', {
        id: 'notifications-blocked',
        type: 'error',
        title:
          'Browser notifications are blocked for this site: allow them from the lock icon in the address bar',
        timeout: 10000
      })
      return
    }

    if (Notification.permission !== 'default') {
      return
    }

    try {
      await Notification.requestPermission()
    } catch (error) {
      console.error(error)
    }
  }

  async createAlert(
    createdAlert: MarketAlert,
    referencePrice?: number,
    askMessage?: boolean
  ) {
    // asked right away, while the click that creates the alert still counts
    // as a user action (later, the browser silently ignores the request)
    this.requestNotificationPermission()

    if (!this.alerts[createdAlert.market]) {
      await this.getAlerts(createdAlert.market)
    }

    aggregatorService.emit('alert', {
      price: createdAlert.price,
      market: createdAlert.market,
      timestamp: createdAlert.timestamp,
      type: AlertEventType.CREATED
    })

    if (askMessage) {
      createdAlert.message = await dialogService.openAsPromise(
        (await import('@/components/alerts/CreateAlertDialog.vue')).default,
        {
          price: +formatMarketPrice(createdAlert.price, createdAlert.market)
        }
      )

      if (typeof createdAlert.message !== 'string') {
        aggregatorService.emit('alert', {
          price: createdAlert.price,
          market: createdAlert.market,
          type: AlertEventType.DELETED
        })
        return
      }
    }

    // the price on the chart (what the alert was placed against) first
    const coinPrice = referencePrice || this.getCoinPrice(createdAlert.market)

    if (coinPrice) {
      createdAlert.above = createdAlert.price > coinPrice
    }

    createdAlert.active = true
    createdAlert.triggered = false

    // a new alert replaces a triggered one at the same price
    this.alerts[createdAlert.market] = this.alerts[createdAlert.market].filter(
      alert => !(alert.triggered && alert.price === createdAlert.price)
    )
    this.alerts[createdAlert.market].push(createdAlert)

    aggregatorService.emit('alert', {
      price: createdAlert.price,
      market: createdAlert.market,
      timestamp: createdAlert.timestamp,
      message: createdAlert.message,
      type: AlertEventType.ACTIVATED
    })

    store.dispatch('app/showNotice', {
      title: `Added ${createdAlert.market} @${formatMarketPrice(
        createdAlert.price,
        createdAlert.market
      )}`,
      type: 'success'
    })

    workspacesService.saveAlerts({
      market: createdAlert.market,
      alerts: this.alerts[createdAlert.market]
    })
  }

  async moveAlert(
    market,
    price,
    newAlert: MarketAlert,
    currentPrice: number
  ): Promise<void> {
    const coinPrice = currentPrice || this.getCoinPrice(market)

    newAlert.triggered = false
    newAlert.active = true
    newAlert.above = coinPrice ? newAlert.price > coinPrice : undefined

    const alert = await this.getAlert(market, price)

    if (alert) {
      this.alerts[market][this.alerts[market].indexOf(alert)] = {
        ...alert,
        ...newAlert
      }
      await workspacesService.saveAlerts({
        market: market,
        alerts: this.alerts[market]
      })
    } else {
      console.error(
        `[alertService] couldn't update alert (alert not found @${price})`,
        this.alerts[market]
      )
    }

    aggregatorService.emit('alert', {
      price,
      market,
      newPrice: newAlert.price,
      type: AlertEventType.UPDATED
    })

    if (newAlert.active) {
      aggregatorService.emit('alert', {
        price: newAlert.price,
        market,
        message: newAlert.message,
        type: AlertEventType.ACTIVATED
      })
    }
  }

  // a triggered alert back on: its line returns to the chart, it triggers
  // again when the price crosses it
  async reactivateAlert(alert: MarketAlert, currentPrice?: number) {
    const stored = await this.getAlert(alert.market, alert.price)

    if (!stored) {
      return
    }

    const coinPrice = currentPrice || this.getCoinPrice(alert.market)

    stored.triggered = false
    stored.active = true
    delete stored.triggeredAt
    stored.above = coinPrice ? stored.price > coinPrice : undefined

    await workspacesService.saveAlerts({
      market: alert.market,
      alerts: this.alerts[alert.market]
    })

    aggregatorService.emit('alert', {
      price: stored.price,
      market: alert.market,
      message: stored.message,
      type: AlertEventType.ACTIVATED
    })
  }

  async removeAlert(removedAlert: MarketAlert) {
    aggregatorService.emit('alert', {
      price: removedAlert.price,
      market: removedAlert.market,
      type: AlertEventType.DELETED
    })

    if (!this.alerts[removedAlert.market]) {
      await this.getAlerts(removedAlert.market)
    }

    if (this.alerts[removedAlert.market].length) {
      const removedAlertIndex = this.alerts[removedAlert.market].findIndex(
        alert => alert.price === removedAlert.price
      )

      if (removedAlertIndex !== -1) {
        this.alerts[removedAlert.market].splice(removedAlertIndex, 1)

        await workspacesService.saveAlerts({
          market: removedAlert.market,
          alerts: this.alerts[removedAlert.market]
        })
      } else {
        console.error(
          `[alertService] couldn't splice alert (no alerts with price @${removedAlert.price})`,
          this.alerts[removedAlert.market]
        )
      }
    } else {
      console.error(
        `[alertService] couldn't update alert (no alerts data for market ${removedAlert.price})`
      )
    }
  }
}

export default new AlertService()
