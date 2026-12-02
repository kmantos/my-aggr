<template>
  <transition-group tag="div" name="stream" class="trades-stream">
    <div
      v-for="item of items"
      :key="item.id"
      class="trades-stream__item"
      :class="[item.side === 'buy' ? '-buy' : '-sell', item.liquidation && '-liquidation']"
      :style="{ '--stream-bg': item.background, '--stream-color': item.color }"
    >
      <img
        v-if="item.logo"
        :src="item.logo"
        class="trades-stream__logo"
        alt=""
      />
      <span v-if="item.liquidation" class="trades-stream__tag">LIQ</span>
      <b class="trades-stream__amount">{{ item.amountLabel }}</b>
      <span class="trades-stream__price">{{ item.priceLabel }}</span>
    </div>
  </transition-group>
</template>

<script lang="ts">
import { Component, Vue } from 'vue-property-decorator'
import tradeStream, { StreamTrade } from '@/services/tradeStream'
import { formatAmount, formatMarketPrice } from '@/services/productsService'
import logos from '@/assets/exchanges'

const LIFETIME = 4000
const MAX_ITEMS = 20

let uid = 0

/**
 * trades over a maximized chart, like a stream chat: new ones come in at the
 * bottom left, push the others up and fade out after a few seconds
 */
@Component({
  name: 'ChartTradesStream'
})
export default class ChartTradesStream extends Vue {
  items = []

  private timers: number[] = []

  mounted() {
    tradeStream.on(this.onTrade)
  }

  beforeDestroy() {
    tradeStream.off(this.onTrade)

    for (const timer of this.timers) {
      clearTimeout(timer)
    }
  }

  // market decimals when known, else same rule as the price axis
  formatPrice(trade: StreamTrade) {
    const label = formatMarketPrice(
      trade.price,
      trade.exchange + ':' + trade.pair
    )

    if (typeof label === 'string') {
      return label
    }

    return (+trade.price).toFixed(trade.price >= 1000 ? 0 : 2)
  }

  onTrade(trade: StreamTrade) {
    const id = ++uid

    this.items.push({
      id,
      side: trade.side,
      liquidation: trade.liquidation,
      background: trade.background,
      color: trade.color,
      logo: logos[trade.exchange],
      amountLabel: '$' + String(formatAmount(trade.amount)).replace(/\s+/g, ''),
      priceLabel: this.formatPrice(trade)
    })

    // oldest out first when it gets crowded
    if (this.items.length > MAX_ITEMS) {
      this.items.splice(0, this.items.length - MAX_ITEMS)
    }

    const timer = window.setTimeout(() => {
      this.timers = this.timers.filter(t => t !== timer)
      this.items = this.items.filter(item => item.id !== id)
    }, LIFETIME)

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
  gap: 0.25em;
  overflow: hidden;
  pointer-events: none;

  &__item {
    display: inline-flex;
    align-items: center;
    gap: 0.5em;
    flex-shrink: 0;
    padding: 0.25em 0.625em 0.25em 0.5em;
    border-radius: var(--radius-sm, 4px);
    font-family: var(--font-numbers);
    font-size: 0.875em;
    white-space: nowrap;
    color: var(--stream-color);
    background-color: var(--stream-bg);
    backdrop-filter: var(--glass);
    box-shadow: 0 0 0 1px var(--border-soft);
  }

  &__logo {
    width: 1.1em;
    height: 1.1em;
  }

  &__tag {
    font-size: 0.75em;
    font-weight: 700;
    letter-spacing: 0.05em;
    opacity: 0.8;
  }

  &__amount {
    font-weight: 700;
  }

  &__price {
    opacity: 0.75;
  }
}

// in: slide from the left; out: fade; the others glide up
.stream-enter-active {
  transition: transform 0.25s ease-out, opacity 0.25s ease-out;
}

.stream-enter {
  opacity: 0;
  transform: translateX(-1.5em);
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
