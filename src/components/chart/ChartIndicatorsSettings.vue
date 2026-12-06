<template>
  <div class="chart-indicators-settings settings-section">
    <div class="settings-section__header">
      <div class="settings-section__title mb0">
        Indicators
        <small v-if="order.length" class="text-color-50">
          · {{ order.length }}
        </small>
      </div>
      <button type="button" class="btn -small" @click="addIndicator">
        <i class="icon-plus mr4"></i> Add indicator
      </button>
    </div>

    <p v-if="!order.length" class="text-color-50">No indicators yet.</p>

    <div
      v-for="(id, index) of order"
      :key="id"
      class="chart-indicators-settings__indicator"
      :class="{ '-error': !!errors[id] }"
    >
      <label class="checkbox-control -small" :title="errors[id]" v-tippy>
        <input
          type="checkbox"
          class="form-control"
          :checked="isVisible(id)"
          @change="$store.dispatch(paneId + '/toggleSerieVisibility', id)"
        />
        <div></div>
        <span>
          <i v-if="errors[id]" class="icon-warning mr4"></i>
          {{ getName(id) }}
        </span>
      </label>
      <div class="chart-indicators-settings__controls">
        <button
          type="button"
          class="btn -text -small"
          title="Move up"
          v-tippy
          :disabled="index === 0"
          @click="move(id, index - 1)"
        >
          <i class="icon-up-thin"></i>
        </button>
        <button
          type="button"
          class="btn -text -small"
          title="Move down"
          v-tippy
          :disabled="index === order.length - 1"
          @click="move(id, index + 1)"
        >
          <i class="icon-down-thin"></i>
        </button>
        <button
          type="button"
          class="btn -text -small"
          title="Edit"
          v-tippy
          @click="editIndicator(id)"
        >
          <i class="icon-edit"></i>
        </button>
        <button
          type="button"
          class="btn -text -small"
          title="Remove"
          v-tippy
          @click="removeIndicator(id)"
        >
          <i class="icon-cross"></i>
        </button>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import Vue from 'vue'
import Component from 'vue-class-component'
import dialogService from '@/services/dialogService'
import { ChartPaneState } from '@/store/panesSettings/chart'

/**
 * "Indicators" tab of the chart settings dialog
 */
@Component({
  name: 'ChartIndicatorsSettings',
  props: {
    paneId: {
      type: String,
      required: true
    }
  }
})
export default class ChartIndicatorsSettings extends Vue {
  paneId: string

  get paneState() {
    return this.$store.state[this.paneId] as ChartPaneState
  }

  // the candles (price) can't be removed: not listed. The others from top
  // to bottom of the chart (by their price scale), the ones drawn over the
  // candles first
  get order(): string[] {
    const ids = Object.keys(this.paneState.indicators)
    const saved = (this.paneState.indicatorOrder || []).filter(
      id => ids.indexOf(id) !== -1
    )
    const order = saved
      .concat(ids.filter(id => saved.indexOf(id) === -1))
      .filter(id => !this.isPrice(id))

    return order
      .map((id, index) => ({ id, index, top: this.getScaleTop(id) }))
      .sort((a, b) => a.top - b.top || a.index - b.index)
      .map(item => item.id)
  }

  isPrice(id: string) {
    const indicator = this.paneState.indicators[id]

    return indicator.libraryId === 'price' || id === 'price'
  }

  getScaleId(id: string) {
    const options = this.paneState.indicators[id].options as any

    return (options && options.priceScaleId) || id
  }

  getMargins(id: string) {
    const scaleId = this.getScaleId(id)
    const priceScale = this.paneState.priceScales[scaleId]
    const options = this.paneState.indicators[id].options as any

    return (
      (priceScale && priceScale.scaleMargins) ||
      (options && options.scaleMargins) || { top: 0, bottom: 0 }
    )
  }

  // over the candles: first
  getScaleTop(id: string) {
    return this.getScaleId(id) === 'right' ? -1 : this.getMargins(id).top
  }

  get errors() {
    return this.paneState.indicatorsErrors || {}
  }

  getName(id: string) {
    const indicator = this.paneState.indicators[id]

    return indicator.displayName || indicator.name || id
  }

  isVisible(id: string) {
    const options = this.paneState.indicators[id].options

    return !options || options.visible !== false
  }

  /**
   * up / down: the indicator and its neighbor swap places on the chart (each
   * keeps its size, see the borders to drag when the layout is unlocked)
   */
  move(id: string, position: number) {
    const order = this.order
    const otherId = order[position]

    if (!otherId) {
      return
    }

    const scaleId = this.getScaleId(id)
    const otherScaleId = this.getScaleId(otherId)

    if (
      scaleId === otherScaleId ||
      scaleId === 'right' ||
      otherScaleId === 'right'
    ) {
      // same spot: only the list order
      this.$store.commit(this.paneId + '/UPDATE_INDICATOR_ORDER', {
        id,
        position: this.paneState.indicatorOrder.indexOf(otherId)
      })
      return
    }

    const [upperId, lowerId] =
      position < order.indexOf(id)
        ? [otherScaleId, scaleId]
        : [scaleId, otherScaleId]
    const upper = this.paneState.priceScales[upperId]
    const lower = this.paneState.priceScales[lowerId]

    if (!upper || !upper.scaleMargins || !lower || !lower.scaleMargins) {
      return
    }

    const round = (value: number) => Math.round(value * 100) / 100
    const start = upper.scaleMargins.top
    const end = 1 - lower.scaleMargins.bottom
    const upperSize = 1 - upper.scaleMargins.top - upper.scaleMargins.bottom
    const lowerSize = 1 - lower.scaleMargins.top - lower.scaleMargins.bottom

    // the lower one goes to the top of the pair, the upper one to the bottom
    this.$store.commit(this.paneId + '/SET_PRICE_SCALE', {
      id: lowerId,
      priceScale: {
        ...lower,
        scaleMargins: {
          top: round(start),
          bottom: round(1 - start - lowerSize)
        }
      }
    })
    this.$store.commit(this.paneId + '/SET_PRICE_SCALE', {
      id: upperId,
      priceScale: {
        ...upper,
        scaleMargins: {
          top: round(end - upperSize),
          bottom: round(1 - end)
        }
      }
    })
  }

  async editIndicator(id: string) {
    dialogService.open(
      (await import('@/components/indicators/IndicatorDialog.vue')).default,
      { paneId: this.paneId, indicatorId: id },
      'indicator'
    )
  }

  removeIndicator(id: string) {
    this.$store.dispatch(this.paneId + '/removeIndicator', { id })
  }

  async addIndicator() {
    // the indicator library adds to the focused pane
    this.$store.commit('app/SET_FOCUSED_PANE', this.paneId)

    dialogService.open(
      (await import('@/components/indicators/IndicatorLibraryDialog.vue'))
        .default,
      {},
      'indicator-library'
    )
  }
}
</script>

<style lang="scss" scoped>
.chart-indicators-settings {
  &__indicator {
    display: flex;
    align-items: center;
    min-height: 2rem;

    &:hover {
      background-color: var(--theme-background-150);
    }

    &.-error {
      color: $red;
    }
  }

  &__controls {
    margin-left: auto;
    display: flex;
  }
}
</style>
