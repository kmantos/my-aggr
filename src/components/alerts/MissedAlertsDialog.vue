<template>
  <Dialog
    ref="dialog"
    class="missed-alerts-dialog"
    size="small"
    @clickOutside="close"
  >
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
 * logo (name on hover), price, how long ago (date on hover)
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
      now: Date.now()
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
// as wide as its rows (within the screen)
.dialog.missed-alerts-dialog .dialog__content {
  width: max-content;
  min-width: 325px;
  max-width: calc(100vw - 2rem);
}

// columns: coin, price, when
.missed-alerts {
  display: grid;
  grid-template-columns: auto auto 1fr;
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
}
</style>
