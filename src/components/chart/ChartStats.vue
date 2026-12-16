<template>
  <div
    v-if="coin && (hasStats || rsi !== null)"
    class="chart-stats"
    :class="{ '-ticker': ticker }"
  >
    <!-- too long for the header: a second copy follows the first and both
    scroll by like a ticker (see fit) -->
    <div class="chart-stats__track" :style="trackStyle">
      <div
        v-for="copy in ticker ? 2 : 1"
        :key="copy"
        :ref="copy === 1 ? 'set' : null"
        class="chart-stats__set"
        :aria-hidden="copy > 1 ? 'true' : null"
      >
        <span
          v-for="item of items"
          :key="item.key"
          class="chart-stats__item"
          :class="item.tint"
          :title="item.title"
          v-tippy
        >
          <em v-if="item.short" class="chart-stats__long">{{ item.label }}</em>
          <em v-if="item.short" class="chart-stats__short">{{ item.short }}</em>
          <em v-else>{{ item.label }}</em>
          <b :class="item.color">{{ item.value }}</b>
          <i v-if="item.countdown" class="chart-stats__countdown">{{
            item.countdown
          }}</i>
          <i v-if="item.distance" :class="item.distanceColor">{{
            item.distance
          }}</i>
        </span>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { Component, Prop, Vue, Watch } from 'vue-property-decorator'
import marketStatsService, { CoinStats } from '@/services/marketStatsService'
import onchainService, { OnchainValues } from '@/services/onchainService'

interface StatItem {
  key: string
  label: string
  // phones
  short?: string
  value: string
  color?: string
  tint?: string
  countdown?: string
  // realized / balanced price: % from the live price
  distance?: string
  distanceColor?: string
  title: string
}

// 8.50B, 912.30M: always 2 decimals
function formatFixed(value: number) {
  const units: [number, string][] = [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K']
  ]

  for (const [size, unit] of units) {
    if (value >= size) {
      return (value / size).toFixed(2) + unit
    }
  }

  return value.toFixed(2)
}

// realized / balanced price chips (BTC charts only)
const ONCHAIN_COINS = ['BTC']
const ONCHAIN_ITEMS = [
  {
    key: 'realizedPrice',
    label: 'RP',
    title:
      'Realized price: the average price every BTC last moved at (the cost basis of the market), and how far it is from the price. Daily value from bitcoin-data.com, a few days behind'
  },
  {
    key: 'balancedPrice',
    label: 'BP',
    title:
      'Balanced price: realized price minus transferred price, a level the price rarely stays under (cycle bottoms), and how far it is from the price. Daily value from bitcoin-data.com, a few days behind'
  }
]

// px per second
const TICKER_SPEED = 40

function getGap(el: HTMLElement) {
  return parseFloat(getComputedStyle(el).paddingRight) || 0
}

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
  onchain: OnchainValues = {}
  now = Date.now()
  // the chips don't fit the header: they scroll by (see fit)
  ticker = false
  // seconds for one full round of the ticker
  tickerDuration = 0

  private unsubscribe: () => void
  private offOnchain: () => void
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

  get trackStyle() {
    return this.ticker
      ? { '--ticker-duration': this.tickerDuration + 's' }
      : null
  }

  // the chips, in order: label (short one on phones), value and its color,
  // chip tint (green / red by state, teal for market-wide values)
  get items(): StatItem[] {
    const stats = this.stats
    const items: StatItem[] = []
    const side = (value: number) => (value >= 0 ? '-up' : '-down')

    if (typeof stats.changeDay === 'number') {
      // over +5% / under -5%: solid bright chip, glowing
      const hot =
        stats.changeDay > 5
          ? '-hot-up'
          : stats.changeDay < -5
            ? '-hot-down'
            : ''

      items.push({
        key: 'day',
        label: '1D',
        value:
          (stats.changeDay >= 0 ? '+' : '') + stats.changeDay.toFixed(2) + '%',
        color: hot ? '' : side(stats.changeDay),
        tint: hot || '-tint' + side(stats.changeDay),
        title:
          "Change since today's daily open at 00:00 UTC (Binance spot), like TradingView"
      })
    }

    if (this.rsi !== null) {
      // oversold (under 30) solid green, overbought (over 70) solid red,
      // both glowing, plain in between
      const hot = this.rsi > 70 ? '-hot-down' : this.rsi < 30 ? '-hot-up' : ''

      items.push({
        key: 'rsi',
        label: 'RSI',
        value: String(this.rsi),
        tint: hot,
        title:
          "RSI (14) of this chart's candles, live: over 70 overbought, under 30 oversold"
      })
    }

    if (typeof stats.funding === 'number') {
      // in % (as shown, 4 decimals): bright red and glowing under -0.005,
      // red under 0.001, plain up to 0.006, green from 0.006, bright green
      // and glowing from 0.01
      const funding = Math.round(stats.funding * 1e4) / 1e4
      const hot =
        funding >= 0.01 ? '-hot-up' : funding < -0.005 ? '-hot-down' : ''
      const fundingZone =
        funding < 0.001 ? '-down' : funding < 0.006 ? '' : '-up'

      items.push({
        key: 'funding',
        label: 'Funding',
        short: 'Fund',
        value: stats.funding.toFixed(4) + '%',
        color: hot ? '' : fundingZone,
        tint: hot || (fundingZone && '-tint' + fundingZone),
        countdown: this.nextFunding,
        title: `Funding rate (Binance perp), next in ${this.nextFunding}`
      })
    }

    if (typeof stats.openInterest === 'number') {
      items.push({
        key: 'oi',
        label: 'OI',
        value: '$' + formatFixed(stats.openInterest),
        title: 'Open interest (Binance perp)'
      })
    }

    if (typeof stats.coinbasePremium === 'number') {
      items.push({
        key: 'cb',
        label: 'CB',
        value:
          (stats.coinbasePremium >= 0 ? '+' : '-') + '$' + this.premiumLabel,
        color: side(stats.coinbasePremium),
        tint: '-tint' + side(stats.coinbasePremium),
        title: 'Coinbase premium: Coinbase USD price minus Binance USDT price'
      })
    }

    if (typeof stats.usdtDominance === 'number') {
      items.push({
        key: 'usdtd',
        label: 'USDT.D',
        value: stats.usdtDominance.toFixed(2) + '%',
        title:
          "USDT dominance: USDT's share of the whole crypto market cap (CoinGecko, every minute)"
      })
    }

    if (typeof stats.btcOverUsdtDominance === 'number') {
      items.push({
        key: 'btcd',
        label: 'BTC/USDT.D',
        short: 'BTC/D',
        value: String(Math.round(stats.btcOverUsdtDominance)),
        title: 'BTC price divided by USDT dominance (BTCUSD / USDT.D), live'
      })
    }

    if (ONCHAIN_COINS.includes(this.coin) && stats.price) {
      for (const onchainItem of ONCHAIN_ITEMS) {
        const level = this.onchain[onchainItem.key]

        if (!level) {
          continue
        }

        // the level under the price (support) green, above it red. The
        // price under the realized price, or within 10% of the balanced
        // price (or under it): solid green, glowing (a cheap zone)
        const distance = ((level - stats.price) / stats.price) * 100
        const color = level <= stats.price ? '-up' : '-down'
        const hot =
          onchainItem.key === 'realizedPrice'
            ? level > stats.price
            : distance > -10

        items.push({
          key: onchainItem.key,
          label: onchainItem.label,
          value: String(Math.round(level)),
          distance:
            (distance >= 0 ? '+' : '−') +
            Math.abs(distance).toFixed(Math.abs(distance) < 10 ? 1 : 0) +
            '%',
          distanceColor: hot ? '' : color,
          tint: hot ? '-hot-up' : '-tint' + color,
          title: onchainItem.title
        })
      }
    }

    return items
  }

  @Watch('coin', { immediate: true })
  onCoinChange(coin: string) {
    if (this.unsubscribe) {
      this.unsubscribe()
      this.unsubscribe = null
    }

    this.stats = {}

    if (ONCHAIN_COINS.includes(coin)) {
      onchainService.get().then(values => {
        if (this.coin === coin) {
          this.onchain = values
        }
      })
    }

    if (coin) {
      this.unsubscribe = marketStatsService.subscribe(coin, stats => {
        this.stats = stats
      })
    }
  }

  mounted() {
    this.offOnchain = onchainService.onChange(values => {
      if (ONCHAIN_COINS.includes(this.coin)) {
        this.onchain = values
      }
    })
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

  // the chips scroll by only when they don't fit (phones, car screens,
  // narrow windows), at the same speed whatever their width
  fit() {
    const el = this.$el
    const sets = this.$refs.set as HTMLElement[]
    const set = sets && sets[0]

    if (!(el instanceof HTMLElement) || !set) {
      return
    }

    // the ticker's set has a gap after its last chip (to the next copy)
    const width = set.offsetWidth - (this.ticker ? getGap(set) : 0)
    const ticker = width > el.clientWidth + 1

    if (ticker !== this.ticker) {
      this.ticker = ticker
    }

    if (ticker) {
      const duration = Math.round(set.offsetWidth / TICKER_SPEED)

      // a new duration restarts the scroll from elsewhere: only on a real
      // change of width
      if (
        !this.tickerDuration ||
        Math.abs(duration - this.tickerDuration) / this.tickerDuration > 0.15
      ) {
        this.tickerDuration = duration
      }
    }
  }

  beforeDestroy() {
    this.offOnchain()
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
  // room for the glow of extreme funding (overflow hidden), layout unchanged
  margin: -0.4em 0.5em;
  padding: 0.4em 0;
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
    // the room the chart keeps for it (STATS_ROW_EM, statsRow.ts)
    box-sizing: border-box;
    height: 33px;
    padding-block: 0;
    // as much bigger as the row (30 to 33px)
    font-size: 0.825em;
  }

  #app.-large-headers.-chart-footer & {
    @include own-row-above;
  }

  // "Car mode" fullscreen: at the top of the chart, over it (Chart.vue)
  #app.-large-headers.-chart-footer &.-top {
    top: 0;
    bottom: auto;
    z-index: 4;
    box-shadow: inset 0 -1px 0 var(--border-soft);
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

  &__track {
    display: inline-flex;
    flex-shrink: 0;
  }

  &__set {
    display: inline-flex;
    align-items: center;
    gap: 0.4em;
    flex-shrink: 0;
  }

  // too long: the two copies scroll by, fading in and out at the edges,
  // paused under the mouse
  &.-ticker {
    -webkit-mask-image: linear-gradient(
      90deg,
      transparent,
      #000 1.5em,
      #000 calc(100% - 1.5em),
      transparent
    );
    mask-image: linear-gradient(
      90deg,
      transparent,
      #000 1.5em,
      #000 calc(100% - 1.5em),
      transparent
    );

    .chart-stats__set {
      padding-right: 2em;
    }

    .chart-stats__track {
      animation: chart-stats-ticker var(--ticker-duration) linear infinite;

      @media (prefers-reduced-motion: reduce) {
        animation: none;
      }
    }

    &:hover .chart-stats__track {
      animation-play-state: paused;
    }
  }

  // chips: green / red by state, plain otherwise
  &__item {
    display: inline-flex;
    align-items: baseline;
    gap: 0.3em;
    flex-shrink: 0;
    padding: 0.1em 0.45em;
    border-radius: 3px;
    // a faint teal, as the BTC/D chip of the header stats mock-up
    background-color: color-mix(
      in srgb,
      var(--theme-accent-base) 12%,
      transparent
    );

    &.-tint-up {
      background-color: color-mix(
        in srgb,
        var(--theme-buy-base) 14%,
        transparent
      );
    }

    &.-tint-down {
      background-color: color-mix(
        in srgb,
        var(--theme-sell-base) 16%,
        transparent
      );
    }

    // extreme 1D / RSI / funding, RP / BP cheap zone: solid bright chip,
    // glowing
    &.-hot-up,
    &.-hot-down {
      // vivid (the theme's green / red are muted)
      --hot: #16c784;
      background-color: var(--hot);
      animation: chart-stats-hot 1.6s ease-in-out infinite;

      em,
      b,
      i {
        color: #fff;
        // readable on the bright green / red (brighter still while glowing)
        text-shadow:
          0 0 1px rgba(0, 0, 0, 0.9),
          0 1px 2px rgba(0, 0, 0, 0.75),
          0 0 4px rgba(0, 0, 0, 0.45);

        // "Car mode": a black outline all around (read at a glance)
        #app.-large-headers & {
          text-shadow:
            -1px -1px 0 #000,
            0 -1px 0 #000,
            1px -1px 0 #000,
            -1px 0 0 #000,
            1px 0 0 #000,
            -1px 1px 0 #000,
            0 1px 0 #000,
            1px 1px 0 #000,
            0 1px 4px rgba(0, 0, 0, 0.8);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        animation: none;
      }
    }

    &.-hot-down {
      --hot: #ea3943;
    }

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

@keyframes chart-stats-hot {
  0%,
  100% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--hot) 70%, transparent);
    filter: brightness(1);
  }

  50% {
    box-shadow: 0 0 0.45em 0.05em
      color-mix(in srgb, var(--hot) 70%, transparent);
    filter: brightness(1.25);
  }
}

@keyframes chart-stats-ticker {
  to {
    transform: translateX(-50%);
  }
}
</style>
