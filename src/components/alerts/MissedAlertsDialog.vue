<template>
  <Dialog ref="dialog" class="missed-alerts-dialog" @clickOutside="close">
    <template v-slot:header>
      <div class="dialog__title">{{ title }}</div>
    </template>
    <ul class="missed-alerts">
      <li v-for="(hit, index) in rows" :key="index" class="missed-alerts__row">
        <img
          v-if="hit.icon"
          :src="hit.icon"
          :title="hit.market"
          v-tippy
          class="missed-alerts__coin"
          alt=""
        />
        <span v-else class="missed-alerts__name">{{ hit.market }}</span>
        <strong class="missed-alerts__price">{{ hit.price }}</strong>
        <span class="missed-alerts__when">
          <span
            :title="hit.date"
            v-tippy
            v-text="formatAgo(now - hit.time)"
          ></span>
          <span v-if="hit.message"> · {{ hit.message }}</span>
        </span>
        <span v-if="reactivated[index]" class="missed-alerts__done">✓</span>
        <button
          v-else
          type="button"
          class="missed-alerts__reactivate"
          title="Reactivate"
          v-tippy
          @click="reactivate(index)"
        >
          <svg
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
import { formatMarketPrice } from '@/services/productsService'
import { getCoinIcon } from '@/utils/coinIcons'

const UNITS: [string, number][] = [
  ['day', 86400],
  ['hour', 3600],
  ['min', 60],
  ['second', 1]
]

/**
 * Price alerts reached while the site was closed (see alertService): coin
 * logo (name on hover), price, how long ago (date on hover), reactivate
 * button (like the alert toast's)
 */
export default {
  components: {
    Btn
  },
  mixins: [DialogMixin],
  props: {
    // { alert, time } (time: ms)
    hits: {
      type: Array,
      required: true
    }
  },
  data() {
    return {
      now: Date.now(),
      // rows turned back on (by index)
      reactivated: {}
    }
  },
  computed: {
    title() {
      return `Alert${this.hits.length > 1 ? 's' : ''} hit while you were away`
    },
    rows() {
      return this.hits.map(({ alert, time }) => ({
        market: alert.market,
        // ex: BTCUSD -> BTC
        icon: getCoinIcon(alert.market.replace(/USD$/, '')),
        price: formatMarketPrice(alert.price, alert.market),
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
      await alertService.reactivateAlert(this.hits[index].alert)
      this.$set(this.reactivated, index, true)
    },
    /**
     * ex: 1 day 4 hours 50 mins and 13 seconds ago
     */
    formatAgo(ms: number) {
      let seconds = Math.max(0, Math.floor(ms / 1000))
      const parts = []

      for (const [unit, size] of UNITS) {
        const value = Math.floor(seconds / size)
        seconds -= value * size

        if (value) {
          parts.push(`${value} ${unit}${value > 1 ? 's' : ''}`)
        }
      }

      if (!parts.length) {
        return 'just now'
      }

      const last = parts.pop()

      return (parts.length ? parts.join(' ') + ' and ' : '') + last + ' ago'
    }
  }
}
</script>

<style lang="scss">
// desktop: roomy, as wide as its rows (within the screen); phones: full
// screen like the other dialogs
@media screen and (min-width: 580px) and (min-height: 421px) {
  .dialog.missed-alerts-dialog .dialog__content {
    width: max-content;
    min-width: 520px;
    max-width: calc(100vw - 4rem);
  }
}

// columns: coin, price, when, reactivate
.missed-alerts {
  display: grid;
  grid-template-columns: auto auto 1fr auto;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  list-style: none;
  margin: 0;
  padding: 0;

  &__row {
    display: contents;
  }

  &__coin {
    width: 1.25em;
    height: 1.25em;
  }

  &__name {
    color: var(--theme-color-100);
  }

  &__price {
    font-family: var(--font-numbers, inherit);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  &__when {
    color: var(--theme-color-100);
  }

  &__reactivate,
  &__done {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.75em;
    height: 1.75em;
  }

  &__reactivate {
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: none;
    color: var(--theme-color-100);
    cursor: pointer;

    svg {
      width: 0.875rem;
      height: 0.875rem;
    }

    &:hover {
      color: var(--theme-accent-base);
      background: color-mix(in srgb, var(--theme-accent-base) 12%, transparent);
    }
  }

  &__done {
    color: var(--theme-accent-base);
  }
}
</style>
