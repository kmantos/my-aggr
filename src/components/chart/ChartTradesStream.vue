<template>
  <transition-group tag="div" name="stream" class="trades-stream">
    <div
      v-for="item of items"
      :key="item.id"
      class="trades-stream__item"
      :class="item.side === 'buy' ? '-buy' : '-sell'"
      :style="item.side === 'buy' ? buyStyle : sellStyle"
    >
      <img
        v-if="item.logo"
        :src="item.logo"
        class="trades-stream__logo"
        alt=""
      />
      <b class="trades-stream__amount">{{ item.amountLabel }}</b>
      <span class="trades-stream__price">{{ item.priceLabel }}</span>
      <span v-if="item.liquidation" class="trades-stream__tag">LIQ</span>
    </div>
  </transition-group>
</template>

<script lang="ts">
import { Component, Prop, Vue, Watch } from 'vue-property-decorator'
import aggregatorService from '@/services/aggregatorService'
import audioService, { AudioFunction } from '@/services/audioService'
import { getThresholdSound } from '@/store/thresholdSounds'
import { formatAmount, formatMarketPrice } from '@/services/productsService'
import { ChartPaneState } from '@/store/panesSettings/chart'
import { Threshold } from '@/store/panesSettings/trades'
import { Trade } from '@/types/types'
import logos from '@/assets/exchanges'

const MAX_ITEMS = 20

let uid = 0

/**
 * trades over the maximized chart, like a stream chat: new ones come in at
 * the bottom left, push the others up and fade out after a few seconds.
 * Listens to the chart's own markets (sources) with its own thresholds
 * (chart settings > Stream), only while mounted (enabled)
 */
@Component({
  name: 'ChartTradesStream'
})
export default class ChartTradesStream extends Vue {
  @Prop({ required: true }) readonly paneId: string

  items = []

  private timers: number[] = []
  // per threshold step, for trades and liquidations (null: no sound)
  private sounds: {
    trades: { buy: AudioFunction; sell: AudioFunction }[]
    liquidations: { buy: AudioFunction; sell: AudioFunction }[]
  } = null

  get paneState(): ChartPaneState {
    return this.$store.state[this.paneId]
  }

  get markets(): { [market: string]: boolean } {
    const pane = this.$store.state.panes.panes[this.paneId]

    return (pane ? pane.markets : []).reduce((output, market) => {
      output[market] = true
      return output
    }, {})
  }

  // custom stream colors (Stream > Trades > General), default: theme's buy / sell
  get buyStyle() {
    const color = this.paneState.streamBuyColor
    return color ? { '--stream-side': color } : null
  }

  get sellStyle() {
    const color = this.paneState.streamSellColor
    return color ? { '--stream-side': color } : null
  }

  get soundKey() {
    const state = this.paneState

    return JSON.stringify([
      !state.audioMuted && this.$store.state.settings.useAudio,
      state.streamThresholds.length,
      state.streamLiquidations.length
    ])
  }

  mounted() {
    aggregatorService.on('trades', this.onTrades)
  }

  @Watch('soundKey', { immediate: true })
  async prepareSounds() {
    const state = this.paneState

    if (state.audioMuted || !this.$store.state.settings.useAudio) {
      this.sounds = null
      return
    }

    const build = async (liquidation: boolean, count: number) => {
      const list = []

      for (let i = 0; i < count; i++) {
        const sound = getThresholdSound(liquidation, i)

        list.push({
          buy: await audioService.buildAudioFunction(sound.buy, 'buy'),
          sell: await audioService.buildAudioFunction(sound.sell, 'sell')
        })
      }

      return list
    }

    this.sounds = {
      trades: await build(false, state.streamThresholds.length),
      liquidations: await build(true, state.streamLiquidations.length)
    }
  }

  // same as the trades panes: the step's sound, louder for bigger amounts
  // only for the streamed trades reaching the Audio tab's minimum
  playSound(trade: Trade, step: number, thresholds: Threshold[]) {
    const state = this.paneState
    const min = trade.liquidation
      ? state.audioMinLiquidation
      : state.audioMinTrade

    if (trade.amount < (min || 0)) {
      return
    }

    const list =
      this.sounds &&
      (trade.liquidation ? this.sounds.liquidations : this.sounds.trades)
    const sound = list && list[Math.min(step, list.length - 1)]

    if (sound && sound[trade.side]) {
      const significant = thresholds[Math.min(1, thresholds.length - 1)]

      sound[trade.side](audioService, trade.amount / significant.amount)
    }
  }

  beforeDestroy() {
    aggregatorService.off('trades', this.onTrades)

    for (const timer of this.timers) {
      clearTimeout(timer)
    }
  }

  onTrades(trades: Trade[]) {
    const markets = this.markets
    const state = this.paneState

    for (let i = 0; i < trades.length; i++) {
      const trade = trades[i]

      if (!markets[trade.exchange + ':' + trade.pair]) {
        continue
      }

      const thresholds = trade.liquidation
        ? state.streamShowLiquidations && state.streamLiquidations
        : state.streamShowTrades && state.streamThresholds

      if (!thresholds || !thresholds.length) {
        continue
      }

      const step = this.getStep(trade.amount, thresholds)

      if (step !== null) {
        this.add(trade)
        this.playSound(trade, step, thresholds)
      }
    }
  }

  // index of the threshold reached, null when not shown
  getStep(amount: number, thresholds: Threshold[]) {
    const last = thresholds[thresholds.length - 1]

    if (amount < thresholds[0].amount || (last.max && amount > last.amount)) {
      return null
    }

    let step = 0

    for (let i = 1; i < thresholds.length; i++) {
      if (amount >= thresholds[i].amount) {
        step = i
      }
    }

    return step
  }

  // market decimals when known, else same rule as the price axis
  formatPrice(trade: Trade) {
    const price = trade.avgPrice || trade.price
    const label = formatMarketPrice(price, trade.exchange + ':' + trade.pair)

    if (typeof label === 'string') {
      return label
    }

    return (+price).toFixed(price >= 1000 ? 0 : 2)
  }

  add(trade: Trade) {
    const id = ++uid

    this.items.push({
      id,
      side: trade.side,
      liquidation: !!trade.liquidation,
      logo: logos[trade.exchange],
      amountLabel:
        '$' + String(formatAmount(trade.amount)).replace(/\s+/g, ''),
      priceLabel: this.formatPrice(trade)
    })

    // oldest out first when it gets crowded
    if (this.items.length > MAX_ITEMS) {
      this.items.splice(0, this.items.length - MAX_ITEMS)
    }

    const timer = window.setTimeout(() => {
      this.timers = this.timers.filter(t => t !== timer)
      this.items = this.items.filter(item => item.id !== id)
    }, (this.paneState.streamDuration || 10) * 1000)

    this.timers.push(timer)
  }
}
</script>

<style lang="scss" scoped>
.trades-stream {
  position: absolute;
  left: 0.75em;
  bottom: 2.5em;
  top: 2.5em;
  z-index: 4;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: flex-start;
  gap: 0.375em;
  overflow: hidden;
  pointer-events: none;

  // "Chart header at the bottom": above the footer, nothing on top
  #app.-chart-footer & {
    top: 0.75em;
    bottom: calc(var(--chart-time-axis, 0px) + 1.375em + 0.5em);
  }

  #app.-chart-footer.-large-headers & {
    bottom: calc(var(--chart-time-axis, 0px) + 2.0625em + 0.5em);
  }

  &__item {
    display: inline-flex;
    align-items: center;
    gap: 0.625em;
    flex-shrink: 0;
    padding: 0.375em 0.875em 0.375em 0.625em;
    border-radius: var(--radius-md, 6px);
    font-family: var(--font-numbers);
    font-size: 1.25em;

    // phones: a bit smaller
    @media screen and (max-width: 600px) {
      font-size: 1em;
    }
    white-space: nowrap;
    color: var(--stream-side);
    background-color: color-mix(
      in srgb,
      var(--stream-side) 18%,
      var(--theme-background-o75)
    );

    &.-buy {
      --stream-side: var(--theme-buy-base);
    }

    &.-sell {
      --stream-side: var(--theme-sell-base);
    }

    backdrop-filter: var(--glass);
    box-shadow: 0 0 0 1px var(--border-soft);
  }

  &__logo {
    width: 1.2em;
    height: 1.2em;
  }

  // liquidations: orange-yellow pill at the end
  &__tag {
    padding: 0.15em 0.45em;
    border-radius: 999px;
    background-color: #ffb020;
    color: #1a1204;
    font-size: 0.7em;
    font-weight: 800;
    letter-spacing: 0.05em;
    line-height: 1.2;
  }

  &__amount {
    font-weight: 700;
  }

  &__price {
    opacity: 0.75;
  }
}

// in: like a live chat message: the pill grows from nothing at the bottom
// (smoothly pushing the others up), fades in and flashes its side color;
// out: fade
.stream-enter-active {
  overflow: hidden;
  animation: stream-in 0.35s ease-out, stream-flash 0.6s ease-out;
}

@keyframes stream-in {
  from {
    max-height: 0;
    margin-top: -0.375em;
    padding-top: 0;
    padding-bottom: 0;
    opacity: 0;
  }

  to {
    max-height: 3em;
    opacity: 1;
  }
}

@keyframes stream-flash {
  from {
    background-color: color-mix(
      in srgb,
      var(--stream-side) 55%,
      var(--theme-background-o75)
    );
    box-shadow: 0 0 0.75em
      color-mix(in srgb, var(--stream-side) 60%, transparent);
  }
}

.stream-leave-active {
  transition: opacity 0.6s ease;
}

.stream-leave-to {
  opacity: 0;
}

.stream-move {
  transition: transform 0.25s ease-out;
}
</style>
