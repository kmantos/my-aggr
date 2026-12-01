<template>
  <div v-if="coin && hasStats" class="chart-stats">
    <span
      v-if="typeof stats.change24h === 'number'"
      class="chart-stats__item"
      title="24h change (Binance)"
      v-tippy
    >
      <em>24h</em>
      <b :class="stats.change24h >= 0 ? '-up' : '-down'">
        {{ stats.change24h >= 0 ? '+' : '' }}{{ stats.change24h.toFixed(2) }}%
      </b>
    </span>
    <span
      v-if="typeof stats.funding === 'number'"
      class="chart-stats__item"
      :title="`Funding rate (Binance perp), next in ${nextFunding}`"
      v-tippy
    >
      <em>Funding</em>
      <b :class="stats.funding >= 0 ? '-up' : '-down'">
        {{ stats.funding.toFixed(4) }}%
      </b>
      <i v-if="nextFunding">{{ nextFunding }}</i>
    </span>
    <span
      v-if="typeof stats.openInterest === 'number'"
      class="chart-stats__item"
      title="Open interest (Binance perp)"
      v-tippy
    >
      <em>OI</em>
      <b>${{ formatAmount(stats.openInterest) }}</b>
    </span>
    <span
      v-if="typeof stats.coinbasePremium === 'number'"
      class="chart-stats__item"
      title="Coinbase premium: Coinbase USD price minus Binance USDT price"
      v-tippy
    >
      <em>CB</em>
      <b :class="stats.coinbasePremium >= 0 ? '-up' : '-down'">
        {{ stats.coinbasePremium >= 0 ? '+' : '-' }}${{ premiumLabel }}
      </b>
    </span>
  </div>
</template>

<script lang="ts">
import { Component, Prop, Vue, Watch } from 'vue-property-decorator'
import marketStatsService, { CoinStats } from '@/services/marketStatsService'
import { formatAmount } from '@/services/productsService'

/**
 * coin stats in the chart header: 24h change, funding, open interest and
 * Coinbase premium
 */
@Component({
  name: 'ChartStats'
})
export default class ChartStats extends Vue {
  @Prop({ required: true }) readonly paneId: string

  stats: CoinStats = {}
  now = Date.now()

  private unsubscribe: () => void
  private clock: number

  get coin(): string {
    const pane = this.$store.state.panes.panes[this.paneId]
    const market =
      pane && this.$store.state.panes.marketsListeners[pane.markets[0]]

    return market && market.base ? market.base : null
  }

  get hasStats() {
    return Object.keys(this.stats).length > 0
  }

  get nextFunding() {
    if (!this.stats.nextFunding) {
      return null
    }

    const minutes = Math.max(
      0,
      Math.round((this.stats.nextFunding - this.now) / 60000)
    )

    return minutes >= 60
      ? `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`
      : `${minutes}m`
  }

  get premiumLabel() {
    const value = Math.abs(this.stats.coinbasePremium)

    return value >= 100 ? value.toFixed(0) : value.toFixed(2)
  }

  formatAmount(value: number) {
    return formatAmount(value)
  }

  @Watch('coin', { immediate: true })
  onCoinChange(coin: string) {
    if (this.unsubscribe) {
      this.unsubscribe()
      this.unsubscribe = null
    }

    this.stats = {}

    if (coin) {
      this.unsubscribe = marketStatsService.subscribe(coin, stats => {
        this.stats = stats
      })
    }
  }

  mounted() {
    this.clock = window.setInterval(() => (this.now = Date.now()), 30000)
  }

  beforeDestroy() {
    clearInterval(this.clock)

    if (this.unsubscribe) {
      this.unsubscribe()
    }
  }
}
</script>

<style lang="scss" scoped>
// shown with the settings button: while the mouse is over the pane (always
// on touch screens)
.chart-stats {
  display: none;

  .pane:hover & {
    display: inline-flex;
  }

  @media (hover: none), (pointer: coarse) {
    display: inline-flex;
  }

  align-items: center;
  gap: 0.75em;
  margin: 0 0.5em;
  font-family: var(--font-numbers);
  font-size: 0.875em;
  white-space: nowrap;
  text-transform: none;

  .pane.-small & {
    display: none;
  }

  &__item {
    display: inline-flex;
    align-items: baseline;
    gap: 0.3em;
  }

  em {
    font-style: normal;
    color: var(--theme-color-50);
  }

  b {
    font-weight: 600;
  }

  i {
    font-style: normal;
    color: var(--theme-color-50);
    font-size: 0.9em;
  }

  .-up {
    color: var(--theme-buy-base);
  }

  .-down {
    color: var(--theme-sell-base);
  }
}
</style>
