<template>
  <div
    class="chart-layout"
    :style="{
      left: axis.left + 'px',
      right: axis.right + 'px',
      top: top,
      bottom: bottom
    }"
    @dblclick="close"
  >
    <chart-price-scale
      v-for="(priceScale, id) of activePriceScales"
      :key="id"
      :paneId="paneId"
      :priceScaleId="id"
      :priceScale="priceScale"
      @update="updatePriceScaleScaleMargins(id, $event)"
      @release="close"
      class="chart-layout__item"
    ></chart-price-scale>
  </div>
</template>

<script lang="ts">
import { getStatsRowEm } from '@/utils/statsRow'
import { Component, Vue } from 'vue-property-decorator'

import { ChartPaneState, PriceScaleSettings } from '@/store/panesSettings/chart'
import ChartPriceScale from './PriceScale.vue'

@Component({
  components: { ChartPriceScale },
  name: 'ChartLayout',
  props: {
    paneId: {
      required: true
    },
    axis: {
      required: true
    },
    layouting: {
      required: true
    }
  }
})
export default class Layout extends Vue {
  paneId: string
  layouting: string
  unsyncableMoveId: string
  axis: {
    left: number
    right: number
    time: number
  }
  activePriceScales: { [id: string]: PriceScaleSettings }

  private _handleEscKey: (event: KeyboardEvent) => void

  // the area above the time axis, and above the footer with "Chart header
  // at the bottom" (same area as chart.ts toChartMargins)
  get bottom() {
    const settings = this.$store.state.settings

    if (!settings.chartHeaderAtBottom) {
      return this.axis.time + 'px'
    }

    const header = 1.375 * (settings.largeHeaders ? 1.5 : 1) + getStatsRowEm()

    return `calc(${this.axis.time}px + ${header}em)`
  }

  // under the header, and its stats row ("Bigger chart headers")
  get top() {
    const settings = this.$store.state.settings
    const header = settings.chartHeaderAtBottom
      ? 0
      : 1.375 * (settings.largeHeaders ? 1.5 : 1) + getStatsRowEm()

    return header + 'em'
  }

  created() {
    this.getActivePriceScales()
  }

  mounted() {
    document.body.classList.add('-unselectable')

    this.bindEscKey()
  }

  beforeDestroy() {
    document.body.classList.remove('-unselectable')

    if (this._handleEscKey) {
      document.removeEventListener('keydown', this._handleEscKey)
    }
  }

  getActivePriceScales() {
    const indicators = (this.$store.state[this.paneId] as ChartPaneState)
      .indicators

    this.activePriceScales = Object.keys(indicators).reduce(
      (priceScales, indicatorId) => {
        if (
          typeof this.layouting === 'string' &&
          indicatorId !== this.layouting
        ) {
          return priceScales
        }
        const priceScaleId = indicators[indicatorId].options.priceScaleId

        if (!priceScales[priceScaleId]) {
          priceScales[priceScaleId] =
            this.$store.state[this.paneId].priceScales[priceScaleId]
          priceScales[priceScaleId].indicators = []
        }

        priceScales[priceScaleId].indicators.push(indicators[indicatorId].name)

        return priceScales
      },
      {}
    )
  }

  updatePriceScaleScaleMargins(priceScaleId, event) {
    if (event.syncable && this.unsyncableMoveId !== event.id) {
      if (!this.syncMoveWithOthers(priceScaleId, event.side, event.value)) {
        this.unsyncableMoveId = event.id
      }
    }

    this.activePriceScales[priceScaleId].scaleMargins = event.value

    this.$store.commit(this.paneId + '/SET_PRICE_SCALE', {
      id: priceScaleId,
      priceScale: this.activePriceScales[priceScaleId]
    })
  }

  syncMoveWithOthers(priceScaleId, side, scaleMargins): boolean {
    const originalScaleMargins =
      this.activePriceScales[priceScaleId].scaleMargins

    let hasSynced = false

    for (const otherId in this.activePriceScales) {
      if (priceScaleId === otherId) {
        continue
      }

      const otherScaleMargins = this.activePriceScales[otherId].scaleMargins

      if (
        otherScaleMargins.top === originalScaleMargins.top &&
        otherScaleMargins.bottom === originalScaleMargins.bottom
      ) {
        // sync overlapping

        Vue.set(this.activePriceScales[otherId], 'scaleMargins', scaleMargins)

        this.$store.commit(this.paneId + '/SET_PRICE_SCALE', {
          id: otherId,
          priceScale: this.activePriceScales[otherId]
        })

        hasSynced = true
      }
    }

    return hasSynced
  }

  close() {
    this.$store.commit(this.paneId + '/TOGGLE_LAYOUTING')
  }

  bindEscKey() {
    if (this._handleEscKey) {
      return
    }

    this._handleEscKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        this.close()
      }
    }

    document.addEventListener('keydown', this._handleEscKey)
  }
}
</script>

<style lang="scss">
.chart-layout {
  position: absolute;
  // the area under the pane header (floating or not): scale margins are
  // saved relative to it, 0 = just under the header
  top: 1.375em;

  #app.-large-headers & {
    top: 2.0625em;
  }

  // "Chart header at the bottom": the area between the top and the footer
  #app.-chart-footer &,
  #app.-chart-footer.-large-headers & {
    top: 0;
  }

  left: 0;
  right: 0;
  bottom: 0;
  z-index: 3;

  + .chart__container .tv-lightweight-charts {
    pointer-events: none;
  }
}
</style>
