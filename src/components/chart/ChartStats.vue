<template>
  <div v-if="coin && (hasStats || rsi !== null)" class="chart-stats">
    <span
      v-if="typeof stats.changeDay === 'number'"
      class="chart-stats__item"
      title="Change since today's daily open at 00:00 UTC (Binance spot), like TradingView"
      v-tippy
    >
      <em>1D</em>
      <b :class="stats.changeDay >= 0 ? '-up' : '-down'">
        {{ stats.changeDay >= 0 ? '+' : '' }}{{ stats.changeDay.toFixed(2) }}%
      </b>
    </span>
    <span
      v-if="rsi !== null"
      class="chart-stats__item"
      title="RSI (14) of this chart's candles, live: 70+ overbought, 30 and below oversold"
      v-tippy
    >
      <em>RSI</em>
      <b :class="rsi >= 70 ? '-down' : rsi <= 30 ? '-up' : ''">{{ rsi }}</b>
    </span>
    <span
      v-if="typeof stats.funding === 'number'"
      class="chart-stats__item"
      :title="`Funding rate (Binance perp), next in ${nextFunding}`"
      v-tippy
    >
      <em class="chart-stats__long">Funding</em>
      <em class="chart-stats__short">Fund</em>
      <b :class="stats.funding >= 0 ? '-up' : '-down'">
        {{ stats.funding.toFixed(4) }}%
      </b>
      <i v-if="nextFunding" class="chart-stats__countdown">{{ nextFunding }}</i>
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
    <span
      v-if="typeof stats.usdtDominance === 'number'"
      class="chart-stats__item"
      title="USDT dominance: USDT's share of the whole crypto market cap (CoinGecko, every minute)"
      v-tippy
    >
      <em>USDT.D</em>
      <b>{{ stats.usdtDominance.toFixed(2) }}%</b>
    </span>
    <span
      v-if="typeof stats.btcOverUsdtDominance === 'number'"
      class="chart-stats__item"
      title="BTC price divided by USDT dominance (BTCUSD / USDT.D), live"
      v-tippy
    >
      <em class="chart-stats__long">BTC/USDT.D</em>
      <em class="chart-stats__short">BTC/D</em>
      <b>{{ Math.round(stats.btcOverUsdtDominance) }}</b>
    </span>
  </div>
</template>

<script lang="ts">
import { Component, Prop, Vue, Watch } from 'vue-property-decorator'
import marketStatsService, { CoinStats } from '@/services/marketStatsService'
import { formatAmount } from '@/services/productsService'

/**
 * coin stats in the chart header: daily change (since 00:00 UTC), funding, open interest,
 * Coinbase premium and, on BTC, USDT dominance and BTC / USDT.D
 */
@Component({
  name: 'ChartStats'
})
export default class ChartStats extends Vue {
  @Prop({ required: true }) readonly paneId: string
  // RSI(14) of the chart's candles (Chart.vue), null without enough candles
  @Prop({ default: null }) readonly rsi: number

  stats: CoinStats = {}
  now = Date.now()

  private unsubscribe: () => void
  private clock: number
  private observer: ResizeObserver
  private observed: Element
  private fitFrame: number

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

  updated() {
    this.observe()
    this.scheduleFit()
  }

  // the header's free space changes (pane size, favorite timeframes...)
  observe() {
    const el = this.$el

    if (
      el === this.observed ||
      !(el instanceof HTMLElement) ||
      typeof ResizeObserver === 'undefined'
    ) {
      return
    }

    if (this.observer) {
      this.observer.disconnect()
    }

    this.observed = el
    this.observer = new ResizeObserver(() => this.scheduleFit())
    this.observer.observe(el)
    this.observer.observe(el.parentElement)

    // the other parts of the header (coin, timeframes...): the room left
    for (const sibling of Array.from(el.parentElement.children)) {
      if (sibling !== el) {
        this.observer.observe(sibling)
      }
    }
  }

  @Watch('$store.state.settings.favoriteTimeframes', { deep: true })
  onFavoritesChange() {
    this.scheduleFit()
  }

  scheduleFit() {
    cancelAnimationFrame(this.fitFrame)
    this.fitFrame = requestAnimationFrame(() => this.fit())
  }

  // not enough room: values only (labels in the tooltips), then without
  // the funding countdown
  fit() {
    const el = this.$el

    if (!(el instanceof HTMLElement)) {
      return
    }

    for (let level = 0; level <= 2; level++) {
      el.classList.toggle('-values', level >= 1)
      el.classList.toggle('-no-countdown', level >= 2)

      if (el.scrollWidth <= el.clientWidth + 1) {
        break
      }
    }
  }

  beforeDestroy() {
    clearInterval(this.clock)
    cancelAnimationFrame(this.fitFrame)

    if (this.observer) {
      this.observer.disconnect()
    }

    if (this.unsubscribe) {
      this.unsubscribe()
    }
  }
}
</script>

<style lang="scss" scoped>
// part of the header (always visible)
.chart-stats {
  display: inline-flex;
  align-items: center;
  gap: 0.75em;
  margin: 0 0.5em;
  font-family: var(--font-numbers);
  font-size: 0.875em;
  white-space: nowrap;
  text-transform: none;
  // the header is the pane's drag handle ("move" cursor): not the stats
  cursor: default;
  // shrinks (and clips) instead of pushing the coin name out of the header
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;

  // phones and "Car mode": a thin frosted row
  // under the header (all values fit), above it when the header is at the
  // bottom. Phones: short labels, no funding countdown
  @mixin own-row {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    margin: 0;
    padding: 0.25em 0.5em;
    gap: 0.75em;
    font-size: 0.75em;
    background-color: var(--theme-background-o75);
    backdrop-filter: var(--glass);
    box-shadow: inset 0 -1px 0 var(--border-soft);
  }

  @mixin own-row-above {
    top: auto;
    bottom: 100%;
    box-shadow: inset 0 1px 0 var(--border-soft);
  }

  @media screen and (max-width: 600px) {
    @include own-row;

    #app.-chart-footer & {
      @include own-row-above;
    }
  }

  #app.-large-headers & {
    @include own-row;
  }

  #app.-large-headers.-chart-footer & {
    @include own-row-above;
  }

  &__short {
    display: none;
  }

  @media screen and (max-width: 600px) {
    &__long,
    &__countdown {
      display: none !important;
    }

    &__short {
      display: inline;
    }
  }

  .pane.-small & {
    display: none;
  }

  &.-values em,
  &.-no-countdown &__countdown {
    display: none !important;
  }

  &__item {
    display: inline-flex;
    align-items: baseline;
    gap: 0.3em;
    flex-shrink: 0;

    @media screen and (max-width: 600px) {
      gap: 0.2em;
    }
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
