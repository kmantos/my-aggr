<template>
  <Dialog ref="dialog" class="missed-alerts-dialog" @clickOutside="close">
    <template v-slot:header>
      <div class="missed-alerts__header">
        <div class="dialog__title">{{ title }}</div>
        <div class="missed-alerts__subtitle">
          Last one {{ formatAgo(now - lastTime) }}
        </div>
      </div>
    </template>
    <ul class="missed-alerts">
      <li v-for="(hit, index) in rows" :key="index" class="missed-alerts__card">
        <img
          v-if="hit.icon"
          :src="hit.icon"
          :title="hit.market"
          v-tippy
          class="missed-alerts__coin"
          alt=""
        />
        <span v-else class="missed-alerts__name">{{ hit.coin }}</span>
        <div class="missed-alerts__info">
          <div class="missed-alerts__top">
            <strong class="missed-alerts__price">{{ hit.price }}</strong>
            <span
              class="missed-alerts__dir"
              :class="hit.above ? '-up' : '-down'"
            >
              {{ hit.above ? '▲ crossed up' : '▼ crossed down' }}
            </span>
          </div>
          <div class="missed-alerts__sub">
            <span :title="hit.date" v-tippy>{{
              formatAgo(now - hit.time)
            }}</span>
            <template v-if="getNow(hit, now)">
              · now
              <span class="missed-alerts__num">{{
                getNow(hit, now).price
              }}</span>
              <span
                class="missed-alerts__num"
                :class="getNow(hit, now).change < 0 ? '-down' : '-up'"
                >{{ getNow(hit, now).text }}</span
              >
            </template>
            <span v-if="hit.message"> · {{ hit.message }}</span>
          </div>
        </div>
        <button
          type="button"
          class="missed-alerts__reactivate"
          :class="{ '-done': reactivated[index] }"
          :title="reactivated[index] ? 'Active again' : 'Reactivate'"
          :disabled="reactivated[index]"
          v-tippy
          @click="reactivate(+index)"
        >
          <svg
            v-if="reactivated[index]"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="3"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M5 12l5 5 9-10" />
          </svg>
          <svg
            v-else
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M3 12a9 9 0 1 0 2.64-6.36L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>
      </li>
    </ul>
    <template v-slot:footer>
      <Btn
        v-if="hits.length > 1"
        type="button"
        class="-text"
        :disabled="allReactivated"
        @click="reactivateAll"
      >
        Reactivate all
      </Btn>
      <Btn
        type="button"
        v-autofocus
        @click="close(true)"
        @mousedown.native.prevent
      >
        OK
      </Btn>
    </template>
  </Dialog>
</template>

<script lang="ts">
import Btn from '@/components/framework/Btn.vue'
import DialogMixin from '@/mixins/dialogMixin'
import alertService from '@/services/alertService'
import { getCoinIcon } from '@/utils/coinIcons'

const UNITS: [string, number][] = [
  ['d', 86400],
  ['h', 3600],
  ['m', 60],
  ['s', 1]
]

/**
 * Price alerts reached while the site was closed (see alertService), as
 * cards: coin logo (name when it has none), price and direction, how long ago
 * (date on hover), the price now, reactivate button (like the alert toast's)
 */
// 2 decimals at most (44139.47, 45000), small coins keep 4 significant
// digits (0.0001234)
function formatPrice(price: number) {
  if (Math.abs(price) >= 1) {
    return String(+price.toFixed(2))
  }

  return String(+price.toPrecision(4))
}

export default {
  components: {
    Btn
  },
  mixins: [DialogMixin],
  props: {
    // { alert, time } (time: ms), oldest first
    hits: {
      type: Array,
      required: true
    }
  },
  data() {
    return {
      now: Date.now(),
      // cards turned back on (by index)
      reactivated: {}
    }
  },
  computed: {
    title() {
      const count = this.hits.length

      return count > 1
        ? `${count} alerts hit while you were away`
        : 'Alert hit while you were away'
    },
    lastTime() {
      return Math.max(...this.hits.map(hit => hit.time))
    },
    allReactivated() {
      return this.hits.every((hit, index) => this.reactivated[index])
    },
    rows() {
      return this.hits.map(({ alert, time }) => ({
        market: alert.market,
        // ex: BTCUSD -> BTC
        coin: alert.market.replace(/USD$/, ''),
        icon: getCoinIcon(alert.market.replace(/USD$/, '')),
        alertPrice: alert.price,
        price: formatPrice(alert.price),
        above: alert.above,
        time,
        date: new Date(time).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'medium'
        }),
        message: alert.message
      }))
    }
  },
  mounted() {
    document.querySelector('.app__wrapper').classList.add('-blur')

    this.timer = setInterval(() => {
      this.now = Date.now()
    }, 1000)
  },
  beforeDestroy() {
    document.querySelector('.app__wrapper').classList.remove('-blur')

    clearInterval(this.timer)
  },
  methods: {
    async reactivate(index: number) {
      if (this.reactivated[index]) {
        return
      }

      this.$set(this.reactivated, index, true)
      await alertService.reactivateAlert(this.hits[index].alert)
    },
    async reactivateAll() {
      for (let i = 0; i < this.hits.length; i++) {
        await this.reactivate(i)
      }
    },
    /**
     * the coin's price now and how far it is from the alert (null until the
     * markets are listened to)
     * @param now only to refresh it every second
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    getNow(hit, now: number) {
      const price = alertService.getCoinPrice(hit.market)

      if (!price) {
        return null
      }

      const change = ((price - hit.alertPrice) / hit.alertPrice) * 100

      return {
        price: formatPrice(price),
        change,
        text: (change > 0 ? '+' : '') + change.toFixed(2) + '%'
      }
    },
    /**
     * ex: 1d 4h ago, 5h 20m ago, 12m ago (2 units at most)
     */
    formatAgo(ms: number) {
      let seconds = Math.max(0, Math.floor(ms / 1000))
      const parts = []

      for (const [unit, size] of UNITS) {
        const value = Math.floor(seconds / size)
        seconds -= value * size

        if (value || parts.length) {
          parts.push(value + unit)
        }
      }

      if (!parts.length) {
        return 'just now'
      }

      return parts.slice(0, 2).join(' ') + ' ago'
    }
  }
}
</script>

<style lang="scss">
// desktop: roomy, as wide as its cards (within the screen); phones: full
// screen like the other dialogs
@media screen and (min-width: 580px) and (min-height: 421px) {
  .dialog.missed-alerts-dialog .dialog__content {
    width: max-content;
    min-width: 520px;
    max-width: calc(100vw - 4rem);
  }
}

// title and "last one" line
.dialog.missed-alerts-dialog .dialog__header {
  height: auto;
}

.missed-alerts {
  display: grid;
  gap: var(--space-2);
  list-style: none;
  margin: 0;
  padding: 0;

  &__subtitle {
    margin-top: 0.125rem;
    font-size: 0.8125rem;
    color: var(--theme-color-100);
  }

  &__card {
    display: grid;
    grid-template-columns: 2rem minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3);
    border: 1px solid var(--border-soft);
    // teal, a bit muted
    border-left: 3px solid
      color-mix(in srgb, var(--theme-accent-base) 55%, transparent);
    border-radius: 8px;
    background: var(--theme-background-150);
  }

  &__coin {
    width: 1.75rem;
    height: 1.75rem;
    justify-self: center;
  }

  &__name {
    font-weight: 600;
    font-size: 0.8125rem;
    text-align: center;
    overflow-wrap: anywhere;
  }

  &__top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  &__price {
    font-size: 1.125rem;
    font-family: var(--font-numbers, inherit);
    font-variant-numeric: tabular-nums;
  }

  &__dir {
    padding: 0.1em 0.45em;
    border-radius: 3px;
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;

    &.-up {
      color: var(--theme-buy-base);
      background: color-mix(in srgb, var(--theme-buy-base) 14%, transparent);
    }

    &.-down {
      color: var(--theme-sell-base);
      background: color-mix(in srgb, var(--theme-sell-base) 16%, transparent);
    }
  }

  &__sub {
    margin-top: 0.125rem;
    font-size: 0.8125rem;
    color: var(--theme-color-100);
  }

  &__num {
    font-family: var(--font-numbers, inherit);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;

    + .missed-alerts__num {
      margin-left: 0.35em;
    }

    &.-up {
      color: var(--theme-buy-base);
    }

    &.-down {
      color: var(--theme-sell-base);
    }
  }

  &__reactivate {
    display: grid;
    place-items: center;
    width: 2.125rem;
    height: 2.125rem;
    padding: 0;
    border: 1px solid var(--border-soft);
    border-radius: 6px;
    background: none;
    color: var(--theme-color-100);
    cursor: pointer;

    svg {
      width: 0.9375rem;
      height: 0.9375rem;
    }

    &:hover:not(.-done) {
      color: var(--theme-accent-base);
      border-color: color-mix(
        in srgb,
        var(--theme-accent-base) 50%,
        transparent
      );
      background: color-mix(in srgb, var(--theme-accent-base) 10%, transparent);
    }

    &.-done {
      color: var(--theme-accent-base);
      border-color: transparent;
      background: color-mix(in srgb, var(--theme-accent-base) 14%, transparent);
      cursor: default;
    }
  }
}
</style>
