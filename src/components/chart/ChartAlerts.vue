<template>
  <div class="chart-alerts settings-section">
    <div class="settings-section__header">
      <span class="settings-section__title mb0">
        {{ market || 'Alerts' }}
        <small v-if="alerts.length" class="text-color-50">
          · {{ alerts.length }} alert{{ alerts.length === 1 ? '' : 's' }}
        </small>
      </span>
      <span v-if="currentPrice" class="chart-alerts__price text-color-50">
        now {{ formatPrice(currentPrice) }}
      </span>
    </div>

    <form class="chart-alerts__add" @submit.prevent="addAlert">
      <input
        v-model="newPrice"
        type="text"
        inputmode="decimal"
        class="form-control"
        :placeholder="currentPrice ? formatPrice(currentPrice) : 'Price'"
        :disabled="!market"
      />
      <button type="submit" class="btn" :disabled="!market || isAdding">
        <i class="icon-plus mr4"></i> Add alert
      </button>
    </form>

    <!-- move the price up / down by the coin's step (1000 for BTC) -->
    <div v-if="currentPrice" class="chart-alerts__nudges">
      <button
        v-for="delta of nudges"
        :key="delta"
        type="button"
        class="btn -small"
        :disabled="!market"
        @click="nudge(delta)"
      >
        {{ delta > 0 ? '+' : '−' }}{{ formatStep(Math.abs(delta)) }}
      </button>
    </div>

    <!-- Chrome notifications (also with the tab in the background) -->
    <p class="chart-alerts__notifications text-color-50">
      <template v-if="notificationPermission === 'granted'">
        <span>Chrome notifications on</span>
        <button
          type="button"
          class="btn -text -small"
          @click="testNotification"
        >
          Test
        </button>
      </template>
      <template v-else-if="notificationPermission === 'denied'">
        Chrome notifications blocked: allow them from the lock icon in the
        address bar, then reload
      </template>
      <template v-else-if="notificationPermission === 'default'">
        <span>Chrome notifications off</span>
        <button
          type="button"
          class="btn -accent -small"
          @click="allowNotifications"
        >
          Allow
        </button>
      </template>
      <template v-else>This browser can't show notifications</template>
    </p>
    <p v-if="testResult" class="chart-alerts__hint text-color-50">
      {{ testResult }}
    </p>

    <p v-if="!alerts.length" class="text-color-50 mb0">
      No {{ market }} alert yet.
    </p>

    <table v-else class="table chart-alerts__table">
      <tbody>
        <tr
          v-for="alert of sortedAlerts"
          :key="alert.price"
          :class="{ '-triggered': alert.triggered }"
        >
          <td class="chart-alerts__price-cell">
            <i class="icon-dollar"></i>
            <input
              type="text"
              inputmode="decimal"
              class="form-control"
              :value="
                typeof drafts[alert.price] === 'string'
                  ? drafts[alert.price]
                  : formatPrice(alert.price)
              "
              :disabled="alert.triggered"
              title="Edit, then Save to move the alert"
              @input="$set(drafts, alert.price, $event.target.value)"
            />
          </td>
          <td v-if="isEdited(alert)" class="chart-alerts__save">
            <button
              type="button"
              class="btn -accent -small"
              @click="saveAlert(alert)"
            >
              Save
            </button>
          </td>
          <td
            v-else
            class="chart-alerts__status"
            :class="{ '-triggered': alert.triggered }"
          >
            {{ alert.triggered ? triggeredLabel(alert) : 'Active' }}
          </td>
          <td v-if="alert.triggered" class="chart-alerts__save">
            <button
              type="button"
              class="btn -accent -small"
              title="Back on: triggers again when the price crosses it"
              v-tippy
              @click="reactivateAlert(alert)"
            >
              Reactivate
            </button>
          </td>
          <td class="table-action">
            <button
              type="button"
              class="btn -text -small"
              title="Remove"
              v-tippy
              @click="removeAlert(alert)"
            >
              <i class="icon-cross"></i>
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script lang="ts">
import { Component, Vue } from 'vue-property-decorator'
import alertService, {
  AlertEvent,
  AlertEventType,
  MarketAlert
} from '@/services/alertService'
import aggregatorService from '@/services/aggregatorService'
import { formatMarketPrice } from '@/services/productsService'
import paneActions from '@/utils/paneActions'

/**
 * Alerts tab of the chart settings: the chart's coin alerts, add / edit price
 * / remove (alerts are checked by the page itself, see alertService)
 */
@Component({
  name: 'ChartAlerts',
  props: {
    paneId: {
      type: String,
      required: true
    }
  }
})
export default class ChartAlerts extends Vue {
  paneId: string

  market: string = null
  currentPrice: number = null
  alerts: MarketAlert[] = []
  newPrice = ''
  isAdding = false
  // edited prices, by original price
  drafts: { [price: string]: string } = {}
  priceFormat: (price: number) => string = null
  notificationPermission = this.getNotificationPermission()
  // after a test: where to look when Chrome's notification didn't show
  testResult = ''

  /**
   * the coin's round step: 1000 above 1000 (BTC), 100 above 100, 10 above
   * 10, 1 above 1, 0.1 below
   */
  get step() {
    const price = this.currentPrice || 0

    if (price > 1000) {
      return 1000
    }

    if (price > 100) {
      return 100
    }

    if (price > 10) {
      return 10
    }

    if (price > 1) {
      return 1
    }

    return 0.1
  }

  // +500 +1000 -500 -1000 (BTC)
  get nudges() {
    return [this.step / 2, this.step, -this.step / 2, -this.step]
  }

  get sortedAlerts() {
    return this.alerts.slice().sort((a, b) => b.price - a.price)
  }

  async created() {
    aggregatorService.on('alert', this.onAlert)

    // the chart knows its alerts market (ex: BTCUSD) and current price
    paneActions.emit(
      'alerts-context',
      this.paneId,
      ({
        market,
        price,
        format
      }: {
        market: string
        price: number
        format: (price: number) => string
      }) => {
        this.market = market
        this.currentPrice = price
        this.priceFormat = format
      }
    )

    this.prefill()

    if (this.market) {
      await this.loadAlerts()
    }
  }

  beforeDestroy() {
    aggregatorService.off('alert', this.onAlert)
  }

  async loadAlerts() {
    const alerts = (await alertService.getAlerts(this.market)) || []

    this.alerts = alerts.map(alert => ({ ...alert }))
  }

  formatPrice(price: number) {
    if (this.priceFormat) {
      return this.priceFormat(price)
    }

    return formatMarketPrice(price, this.market)
  }

  // the round price nearest to the current one (48081 -> 48000, 48600 ->
  // 49000 for BTC)
  prefill() {
    if (!this.currentPrice) {
      return
    }

    this.newPrice = this.formatStep(
      Math.round(this.currentPrice / this.step) * this.step
    )
  }

  // the typed price (or the current one) moved by delta
  nudge(delta: number) {
    const price = this.parsePrice(this.newPrice) || this.currentPrice

    if (!price) {
      return
    }

    const nudged = price + delta

    if (nudged > 0) {
      this.newPrice = this.formatStep(nudged)
    }
  }

  // no float noise (0.1 + 0.05), no useless decimals
  formatStep(value: number) {
    return String(+value.toFixed(4))
  }

  getNotificationPermission() {
    return 'Notification' in window ? Notification.permission : 'unsupported'
  }

  async allowNotifications() {
    await alertService.requestNotificationPermission()
    this.notificationPermission = this.getNotificationPermission()
  }

  // sample alert: pop up, sound and Chrome notification
  async testNotification() {
    const shown = await alertService.testAlert(
      this.market || undefined,
      this.currentPrice || undefined
    )

    this.testResult = shown
      ? "Chrome notification sent. Not on screen? Turn on notifications for Chrome in the computer's settings (Windows: Notifications, Focus assist / Do not disturb off; Mac: System Settings › Notifications › Google Chrome)"
      : "Chrome refused the notification: check this site's notification permission (lock icon in the address bar)"
  }

  parsePrice(value: string) {
    const price = +value.replace(/[^0-9.]/g, '')

    return price > 0 ? price : null
  }

  async addAlert() {
    const price = this.parsePrice(this.newPrice)

    if (!price || !this.market) {
      return
    }

    if (this.alerts.some(alert => alert.price === price && !alert.triggered)) {
      this.prefill()
      return
    }

    this.isAdding = true

    try {
      await alertService.createAlert(
        {
          price,
          market: this.market,
          timestamp: Math.floor(Date.now() / 1000),
          active: false
        },
        this.currentPrice
      )
      this.prefill()
    } finally {
      this.isAdding = false
    }
  }

  // "Triggered 17:29" (with the date when not today)
  triggeredLabel(alert: MarketAlert) {
    if (!alert.triggeredAt) {
      return 'Triggered'
    }

    const date = new Date(alert.triggeredAt)
    const today = new Date().toDateString() === date.toDateString()

    return (
      'Triggered ' +
      date.toLocaleString(
        undefined,
        today
          ? { hour: '2-digit', minute: '2-digit' }
          : {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit'
            }
      )
    )
  }

  // price typed but not saved yet
  isEdited(alert: MarketAlert) {
    const draft = this.drafts[alert.price]

    return typeof draft === 'string' && draft !== this.formatPrice(alert.price)
  }

  // the alert only moves when Save is clicked
  async saveAlert(alert: MarketAlert) {
    const draft = this.drafts[alert.price]
    const price = this.parsePrice(draft || '')

    this.$delete(this.drafts, alert.price)

    if (!price || price === alert.price) {
      return
    }

    await alertService.moveAlert(
      alert.market,
      alert.price,
      { ...alert, price, active: false },
      this.currentPrice
    )
  }

  async removeAlert(alert: MarketAlert) {
    await alertService.removeAlert(alert)
  }

  async reactivateAlert(alert: MarketAlert) {
    await alertService.reactivateAlert(alert, this.currentPrice)
  }

  // keep the list in sync (alerts placed / moved / removed on the chart too)
  onAlert({ price, market, type, newPrice }: AlertEvent) {
    if (market !== this.market) {
      return
    }

    const index = this.alerts.findIndex(alert => alert.price === price)

    if (type === AlertEventType.CREATED && index === -1) {
      this.alerts.push({ price, market })
    } else if (
      type === AlertEventType.CREATED &&
      this.alerts[index].triggered
    ) {
      // placed again at the price of a triggered alert: replaces it
      this.alerts.splice(index, 1, { price, market })
    } else if (index === -1) {
      return
    } else if (type === AlertEventType.DELETED) {
      this.alerts.splice(index, 1)
    } else if (type === AlertEventType.TRIGGERED) {
      this.$set(this.alerts[index], 'triggered', true)
      this.$set(this.alerts[index], 'triggeredAt', Date.now())
    } else if (type === AlertEventType.UPDATED) {
      this.$set(this.alerts[index], 'price', newPrice)
    } else if (type === AlertEventType.ACTIVATED) {
      this.$set(this.alerts[index], 'active', true)
      this.$set(this.alerts[index], 'triggered', false)
    } else if (type === AlertEventType.DEACTIVATED) {
      this.$set(this.alerts[index], 'active', false)
    }
  }
}
</script>

<style lang="scss" scoped>
.chart-alerts {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;

  .settings-section__header {
    margin-bottom: 0;
  }

  &__add {
    display: flex;
    gap: 0.5rem;

    .form-control {
      flex-grow: 1;
      min-width: 0;
      font-family: $font-monospace;
    }
  }

  &__notifications {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0.75rem 0 0.5rem;
    font-size: 0.875em;
  }

  &__hint {
    margin: 0 0 0.5rem;
    font-size: 0.8125em;
  }

  &__nudges {
    display: flex;
    gap: 0.5rem;
    margin-top: 0.5rem;

    .btn {
      flex: 1 1 0;
      justify-content: center;
      font-family: $font-monospace;
    }
  }

  &__table {
    width: 100%;

    td {
      vertical-align: middle;
    }

    // dimmed, but not its Reactivate button
    tr.-triggered td:not(.chart-alerts__save) {
      opacity: 0.6;
    }
  }

  &__price-cell {
    display: flex;
    align-items: center;
    gap: 0.25rem;

    i {
      opacity: 0.5;
      font-size: 0.75em;
    }

    .form-control {
      width: 100%;
      min-width: 0;
      padding: 0.25rem 0.375rem;
      border-color: transparent;
      background: none;
      font-family: $font-monospace;

      &:hover:not(:disabled),
      &:focus {
        border-color: var(--theme-background-200);
      }
    }
  }

  &__save {
    text-align: right;
    // room between the status ("Triggered 05:15 PM") and the button
    padding-left: 0.75rem;
  }

  &__status {
    white-space: nowrap;
    text-align: right;
    font-weight: 600;
    color: var(--theme-buy-100);

    &.-triggered {
      color: inherit;
      font-weight: 400;
    }
  }
}
</style>
