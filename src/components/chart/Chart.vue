<template>
  <div class="pane-chart" :style="{ '--chart-time-axis': axis.time + 'px' }">
    <pane-header
      ref="paneHeader"
      :paneId="paneId"
      :settings="() => import('@/components/chart/ChartDialog.vue')"
    >
      <!-- favorite timeframes (stars in the timeframe list) -->
      <button
        v-for="favorite of favoriteList"
        :key="favorite.value"
        @click="selectTimeframe(favorite.value)"
        title="Maintain shift key to change timeframe on all charts"
        class="btn pane-chart__timeframe pane-header__highlight -text -cases"
        :class="{ '-current': favorite.value == timeframe }"
      >
        <span>{{ favorite.label }}</span>
      </button>
      <Btn
        ref="timeframeButton"
        @click="toggleTimeframeDropdown($event, $refs.timeframeButton)"
        class="-arrow -cases pane-header__highlight pane-chart__timeframe-selector"
      >
        <span>{{ !isKnownTimeframe ? timeframeForHuman : '' }}</span>
      </Btn>
      <hr />
      <chart-stats
        v-if="$store.state.settings.showMarketStats"
        :pane-id="paneId"
      />
    </pane-header>
    <chart-layout
      v-if="layouting"
      :pane-id="paneId"
      :layouting="layouting"
      :axis="axis"
    ></chart-layout>
    <!-- layout unlocked: drag the borders between candles, volume... -->
    <chart-scale-edges
      v-else-if="!$store.state.panes.locked"
      :pane-id="paneId"
      :axis="axis"
    />

    <div class="chart__container" ref="chartContainer"></div>
    <!-- candle info: only while hovering a candle -->
    <div
      v-if="hasData && candle && $store.state.settings.showCandleInfo"
      class="pane-chart__legend"
    >
      <div class="pane-chart__legend-row">
        <span><em>O</em>{{ candle.open }}</span>
        <span><em>H</em>{{ candle.high }}</span>
        <span><em>L</em>{{ candle.low }}</span>
        <span><em>C</em>{{ candle.close }}</span>
        <span :class="candle.change >= 0 ? '-up' : '-down'">
          {{ candle.change >= 0 ? '+' : '' }}{{ candle.change.toFixed(2) }}%
        </span>
      </div>
      <div class="pane-chart__legend-row">
        <span
          ><em>Buy</em><b class="-up">{{ candle.buy }}</b></span
        >
        <span
          ><em>Sell</em><b class="-down">{{ candle.sell }}</b></span
        >
        <span>
          <em>Δ</em>
          <b :class="candle.delta >= 0 ? '-up' : '-down'">
            {{ candle.deltaLabel }}
          </b>
        </span>
        <span v-if="candle.liquidations">
          <em title="Liquidated longs / shorts" v-tippy>Liq</em>
          <b class="-down">{{ candle.longsLiquidated }}</b>
          <i>/</i>
          <b class="-up">{{ candle.shortsLiquidated }}</b>
        </span>
        <span><em>Trades</em>{{ candle.count }}</span>
      </div>
    </div>
    <!-- scrolled back in time: back to the latest candles (like
    TradingView), bottom right of the candles, clear of the axes -->
    <transition name="pane-chart-latest">
      <button
        v-if="hasData && scrolledBack"
        type="button"
        class="pane-chart__latest"
        :style="{
          right: axis.right + 12 + 'px',
          bottom: latestBottom
        }"
        title="Go to the latest candles"
        v-tippy="{ placement: 'left' }"
        @click="resetTimeScale"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="m6 17 5-5-5-5" />
          <path d="m13 17 5-5-5-5" />
        </svg>
      </button>
    </transition>
    <!-- live candle $ volume and $ liquidations, right of it -->
    <template v-if="hasData">
      <div
        v-for="label in liveLabels"
        :key="label.id"
        class="pane-chart__live-label"
        :class="{ '-left': label.flip }"
        :style="{
          left: label.left + 'px',
          top: label.top + 'px',
          color: label.color
        }"
      >
        {{ label.text }}
      </div>
    </template>
    <!-- corner of the axes: same as double clicking the price axis, colored
    while the chart is auto scaled -->
    <div
      v-if="hasData && axis.right && axis.time"
      class="pane-chart__corner"
      :style="{ width: axis.right + 'px', height: axis.time + 'px' }"
    >
      <button
        type="button"
        class="pane-chart__corner-btn"
        :class="{ '-on': autoScaled }"
        title="Auto scale the price"
        v-tippy="{ placement: 'top' }"
        @click="resetPriceScale"
      >
        A
      </button>
    </div>
    <!-- loading: chart area, price axis (right), time axis (bottom) -->
    <!-- live trades like a stream chat, always on (chart settings > Stream),
    hover / tap it for the history -->
    <chart-trades-stream :pane-id="paneId" />
    <div v-if="!hasData" class="pane-chart__skeleton">
      <div class="skeleton pane-chart__skeleton-plot">
        <div class="pane-chart__skeleton-candles">
          <div
            v-for="(candle, index) of skeletonCandles"
            :key="index"
            class="pane-chart__skeleton-candle"
          >
            <i
              class="-wick"
              :style="{ top: candle.wickTop + '%', height: candle.upperWick + '%' }"
            ></i>
            <i
              class="-wick"
              :style="{
                top: candle.bodyTop + candle.bodyHeight + '%',
                height: candle.lowerWick + '%'
              }"
            ></i>
            <i
              class="-body"
              :style="{ top: candle.bodyTop + '%', height: candle.bodyHeight + '%' }"
            ></i>
          </div>
        </div>
      </div>
      <div class="pane-chart__skeleton-axis -price">
        <div v-for="n in 6" :key="n" class="skeleton"></div>
      </div>
      <div class="pane-chart__skeleton-axis -time">
        <div v-for="n in 5" :key="n" class="skeleton"></div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { Component, Mixins } from 'vue-property-decorator'

import paneActions from '@/utils/paneActions'
import Chart from './chart'
import { formatAmount } from '@/services/productsService'

import { getTimeframeForHuman, sleep } from '@/utils/helpers'
import { ChartPaneState } from '@/store/panesSettings/chart'

import aggregatorService from '@/services/aggregatorService'
import { AlertEvent } from '@/services/alertService'

import PaneMixin from '@/mixins/paneMixin'
import PaneHeader from '@/components/panes/PaneHeader.vue'
import ChartLayout from '@/components/chart/Layout.vue'
import ChartScaleEdges from '@/components/chart/ScaleEdges.vue'
import Btn from '@/components/framework/Btn.vue'
import ChartStats from '@/components/chart/ChartStats.vue'
import ChartTradesStream from '@/components/chart/ChartTradesStream.vue'

import { Trade } from '@/types/types'

// gray candles of the loading placeholder: a fixed up and down path, in % of
// the plot height (top / height of the wick and the body)
function getSkeletonCandles(count = 32) {
  const candles = []
  let price = 0

  for (let i = 0; i < count; i++) {
    const open = price
    const close = open + Math.sin(i * 0.55) * 5 + Math.cos(i * 1.7) * 3
    const high = Math.max(open, close) + 1.5 + ((i * 7) % 4)
    const low = Math.min(open, close) - 1.5 - ((i * 5) % 3)

    candles.push({ open, close, high, low })
    price = close
  }

  const max = Math.max(...candles.map(candle => candle.high))
  const min = Math.min(...candles.map(candle => candle.low))
  const toPercent = value => ((max - value) / (max - min)) * 100

  // the wick is drawn above and below the body only (not through it)
  return candles.map(candle => {
    const wickTop = toPercent(candle.high)
    const bodyTop = toPercent(Math.max(candle.open, candle.close))
    const bodyHeight = Math.max(
      1,
      toPercent(Math.min(candle.open, candle.close)) - bodyTop
    )

    return {
      wickTop,
      upperWick: bodyTop - wickTop,
      bodyTop,
      bodyHeight,
      lowerWick: Math.max(0, toPercent(candle.low) - bodyTop - bodyHeight)
    }
  })
}

@Component({
  name: 'Chart',
  components: {
    ChartLayout,
    ChartScaleEdges,
    PaneHeader,
    Btn,
    ChartStats,
    ChartTradesStream
  }
})
export default class ChartComponent extends Mixins(PaneMixin) {
  // skeleton until the first bars
  hasData = false

  // placeholder candles while loading (fixed gentle path, gray)
  skeletonCandles = getSkeletonCandles()

  // candle info line (hovered candle, or the live one)
  candle: any = null
  private hoveredTime: number = null
  private crosshairInstance: any = null

  // state of the axes (corner buttons)
  // not on the latest candles: "go to the latest candles" button
  scrolledBack = false
  autoScaled = true
  private axesInterval: number
  private liveLabelsInterval: number

  // live candle amounts right of it (see getLiveLabels)
  liveLabels: {
    id: string
    text: string
    left: number
    top: number
    flip: boolean
    color: string
  }[] = []
  private liveLabelsKey = '[]'
  private liveLabelsContext: CanvasRenderingContext2D
  private axesFrame: number
  // refit the chart whenever the pane's size changes, whatever the cause
  private sizeObserver: ResizeObserver
  private observedSize = ''
  private sizeFrame: number
  private axesEvents = [
    'wheel',
    'pointerdown',
    'pointermove',
    'pointerup',
    'dblclick',
    'touchend'
  ]

  axis = {
    top: 0,
    left: 0,
    right: 0,
    time: 0
  }

  private chart: Chart

  get layouting() {
    this.refreshAxisSize()
    return (this.$store.state[this.paneId] as ChartPaneState).layouting
  }

  // go to latest button: above the time axis (and the header when it's at
  // the bottom), 5% of the chart higher
  get latestBottom() {
    const settings = this.$store.state.settings
    const header = settings.chartHeaderAtBottom
      ? ` + ${1.375 * (settings.largeHeaders ? 1.5 : 1)}em`
      : ''

    return `calc(${this.axis.time + 12}px + 5%${header})`
  }

  get favoriteTimeframes() {
    return this.$store.state.settings.favoriteTimeframes
  }

  get timeframe() {
    return this.$store.state[this.paneId].timeframe
  }

  // favorites in order: ticks, then by duration (seconds to weeks)
  get favoriteList() {
    return Object.keys(this.favoriteTimeframes)
      .map(value => ({
        value,
        label: getTimeframeForHuman(value),
        ticks: /t$/.test(value),
        size: parseFloat(value)
      }))
      .sort((a, b) =>
        a.ticks !== b.ticks ? (a.ticks ? -1 : 1) : a.size - b.size
      )
  }

  get isKnownTimeframe() {
    return Object.keys(this.favoriteTimeframes).indexOf(this.timeframe) !== -1
  }

  get timeframeForHuman() {
    if (!this.timeframe) {
      return 'ERR'
    }

    return getTimeframeForHuman(this.timeframe)
  }

  $refs!: {
    chartContainer: HTMLElement
    paneHeader: PaneHeader
    timeframeButton: HTMLElement
  }

  mounted() {
    this.chart = new Chart(this.paneId, this.$refs.chartContainer)
    this.chart.onDataChange = hasData => {
      this.hasData = hasData

      if (hasData) {
        this.refreshAxisSize()
        this.scheduleAxesState()
      }
    }
    this.hasData = this.chart.hasData

    this.bindAggregator()

    // axis buttons: updated on the next frame after any user action on the
    // chart (no event when the price scale is dragged), periodic fallback
    for (const event of this.axesEvents) {
      this.$refs.chartContainer.addEventListener(event, this.scheduleAxesState, {
        passive: true
      })
    }
    this.axesInterval = window.setInterval(() => this.refreshAxesState(), 2000)
    this.liveLabelsInterval = window.setInterval(
      () => this.refreshLiveLabels(),
      250
    )

    if (typeof ResizeObserver !== 'undefined') {
      this.sizeObserver = new ResizeObserver(this.onSizeObserved)
      this.sizeObserver.observe(this.$el)
    }

    paneActions.on('restart', this.onRestartAction)
    paneActions.on('zoom', this.onZoomAction)
    paneActions.on('alerts-context', this.onAlertsContextAction)
    paneActions.on('price', this.onPriceAction)
  }

  destroyChart() {
    this.unbindAggregator()

    this.chart.destroy()
  }

  beforeDestroy() {
    clearInterval(this.axesInterval)
    clearInterval(this.liveLabelsInterval)
    cancelAnimationFrame(this.axesFrame)
    cancelAnimationFrame(this.sizeFrame)

    if (this.sizeObserver) {
      this.sizeObserver.disconnect()
    }

    for (const event of this.axesEvents) {
      this.$refs.chartContainer.removeEventListener(
        event,
        this.scheduleAxesState
      )
    }

    if (this.crosshairInstance) {
      try {
        this.crosshairInstance.unsubscribeCrosshairMove(this.onCrosshairMove)
      } catch (error) {
        // chart already destroyed
      }
    }
    paneActions.off('restart', this.onRestartAction)
    paneActions.off('zoom', this.onZoomAction)
    paneActions.off('alerts-context', this.onAlertsContextAction)
    paneActions.off('price', this.onPriceAction)

    this.destroyChart()
  }

  // actions triggered from the chart settings dialog
  // the alerts tab needs the chart's alerts market, current price and format
  onAlertsContextAction(
    paneId: string,
    callback: (context: {
      market: string
      price: number
      format: (price: number) => string
    }) => void
  ) {
    if (paneId === this.paneId) {
      const api = this.chart.getPriceApi()

      callback({
        market: this.chart.mainIndex,
        price: this.chart.getPrice(),
        format: api ? price => api.priceFormatter().format(price) : null
      })
    }
  }

  // price shown by this chart (tab title)
  onPriceAction(paneId: string, callback: (price: number) => void) {
    if (paneId === this.paneId) {
      callback(this.chart.getLastPrice())
    }
  }

  onRestartAction(paneId: string) {
    if (paneId === this.paneId) {
      this.restart()
    }
  }

  onZoomAction(
    paneId: string,
    { zoom, scrollToLatest }: { zoom: number; scrollToLatest?: boolean }
  ) {
    if (paneId === this.paneId) {
      this.chart.setZoom(zoom, scrollToLatest)
    }
  }

  /**
   * live candle amounts in the space right of it: $ liquidated (longs +
   * shorts) in the middle of the liquidations scale, $ traded 30% above the
   * bottom of the candles area (hidden while none, or the candle off screen)
   */
  refreshLiveLabels() {
    const labels = this.getLiveLabels()
    const key = JSON.stringify(labels)

    if (key !== this.liveLabelsKey) {
      this.liveLabelsKey = key
      this.liveLabels = labels
    }
  }

  getLiveLabels() {
    const chart = this.chart
    const renderer = chart && chart.activeRenderer
    const container = this.$refs.chartContainer as HTMLElement

    if (!renderer || !chart.chartInstance || !container) {
      return []
    }

    const timeScale = chart.chartInstance.timeScale()
    const x = timeScale.timeToCoordinate(
      (renderer.timestamp + (chart.timezoneOffset || 0)) as any
    )
    const width = timeScale.width()

    if (x === null || x < 0 || x > width) {
      return []
    }

    const gap = timeScale.options().barSpacing / 2 + 8
    const height = container.clientHeight - this.axis.time
    // same as the axes text
    const color = chart.chartInstance.options().layout.textColor
    const labels = []

    // right of the candle, pushed back when it would go over the price
    // axis, left of the candle only when there's no room at all
    const place = (text: string) => {
      const textWidth = this.measureLiveLabel(text)
      const room = width - 4 - textWidth
      const flip = room < x

      return {
        left: Math.round(
          this.axis.left + (flip ? x - gap : Math.min(x + gap, room))
        ),
        flip
      }
    }

    // middle of an indicator's price scale (its share of the candles area,
    // as applied to the chart), null when it's not on the chart / hidden
    const getMiddle = (libraryId: string) => {
      const indicator = chart.loadedIndicators.find(
        indicator =>
          indicator.libraryId === libraryId || indicator.id === libraryId
      )
      const api = indicator && indicator.apis[0]

      if (!api || api.options().visible === false) {
        return null
      }

      const margins = api.priceScale().options().scaleMargins

      return margins.top + (1 - margins.top - margins.bottom) / 2
    }

    const volume = (renderer.bar.vbuy || 0) + (renderer.bar.vsell || 0)

    if (volume > 0) {
      const middle = getMiddle('volume')

      labels.push({
        id: 'volume',
        text: '$' + formatAmount(volume),
        // no volume indicator: 30% above the bottom
        top: Math.round(
          container.offsetTop + height * (middle === null ? 0.7 : middle)
        ),
        color,
        ...place('$' + formatAmount(volume))
      })
    }

    const liquidations = (renderer.bar.lbuy || 0) + (renderer.bar.lsell || 0)
    const liquidationsMiddle = getMiddle('liquidations')

    if (liquidationsMiddle !== null && liquidations > 0) {
      labels.push({
        id: 'liquidations',
        text: '$' + formatAmount(liquidations),
        top: Math.round(container.offsetTop + height * liquidationsMiddle),
        color,
        ...place('$' + formatAmount(liquidations))
      })
    }

    return labels
  }

  // width of a live label's text (same font as .pane-chart__live-label)
  measureLiveLabel(text: string) {
    if (!this.liveLabelsContext) {
      this.liveLabelsContext = document.createElement('canvas').getContext('2d')
    }

    const style = getComputedStyle(this.$el)
    const fontSize =
      parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.875

    this.liveLabelsContext.font = `600 ${fontSize}px ${style.getPropertyValue('--font-numbers')}`

    return this.liveLabelsContext.measureText(text).width
  }

  // what double clicking the price axis does
  resetPriceScale() {
    this.chart.resetPriceScales()
    this.refreshAxesState()
  }

  // what double clicking the time axis does
  resetTimeScale() {
    this.chart.chartInstance.timeScale().resetTimeScale()
    this.refreshAxesState()
  }

  onCrosshairMove(param) {
    // chart times include the "Use local time" offset: back to UTC (the time
    // the candle data is stored with)
    this.hoveredTime =
      typeof param.time === 'number'
        ? param.time - (this.chart.timezoneOffset || 0)
        : null
    this.refreshCandle(param)
  }

  refreshCandle(param?) {
    const api = this.chart && this.chart.getPriceApi()
    const bar =
      api && param && param.seriesData ? param.seriesData.get(api) : null
    const time = this.hoveredTime

    // nothing hovered (or no candle there): hidden
    if (time === null || !bar || typeof bar.open !== 'number') {
      this.candle = null
      return
    }

    const format = (price: number) => api.priceFormatter().format(price)
    const totals = this.chart.getCandleTotals(time)
    const delta = totals.vbuy - totals.vsell

    this.candle = {
      open: format(bar.open),
      high: format(bar.high),
      low: format(bar.low),
      close: format(bar.close),
      change: bar.open ? ((bar.close - bar.open) / bar.open) * 100 : 0,
      buy: formatAmount(totals.vbuy),
      sell: formatAmount(totals.vsell),
      delta,
      deltaLabel: (delta >= 0 ? '+' : '-') + formatAmount(Math.abs(delta)),
      liquidations: totals.lbuy + totals.lsell > 0,
      // a liquidated long is a forced sell, a liquidated short a forced buy
      longsLiquidated: formatAmount(totals.lsell),
      shortsLiquidated: formatAmount(totals.lbuy),
      count: (totals.cbuy + totals.csell).toLocaleString()
    }
  }

  // once per frame at most (mouse moves only count while dragging)
  scheduleAxesState(event?) {
    if (
      this.axesFrame ||
      (event && event.type === 'pointermove' && !event.buttons)
    ) {
      return
    }

    this.axesFrame = requestAnimationFrame(() => {
      this.axesFrame = null
      this.refreshAxesState()
    })
  }

  refreshAxesState() {
    const chart = this.chart && this.chart.chartInstance

    if (!chart || !this.hasData) {
      return
    }

    // the chart can be rebuilt (restart): follow its crosshair
    if (this.crosshairInstance !== chart) {
      if (this.crosshairInstance) {
        try {
          this.crosshairInstance.unsubscribeCrosshairMove(this.onCrosshairMove)
        } catch (error) {
          // already destroyed
        }
      }

      chart.subscribeCrosshairMove(this.onCrosshairMove)
      // scroll of the time axis: the "go to the latest candles" button follows
      chart
        .timeScale()
        .subscribeVisibleLogicalRangeChange(this.scheduleAxesState)
      this.crosshairInstance = chart
    }

    try {
      // scrolled back in time: negative position
      this.scrolledBack = chart.timeScale().scrollPosition() < -1
      this.autoScaled = chart.priceScale('right').options().autoScale
    } catch (error) {
      // chart being rebuilt
    }
  }

  onTrades(trades: Trade[]) {
    this.chart.queueTrades(trades)
  }

  onAlert(alertEvent: AlertEvent) {
    this.chart.onAlert(alertEvent)
  }

  bindAggregator() {
    aggregatorService.on('trades', this.onTrades)
    aggregatorService.on('alert', this.onAlert)
  }

  unbindAggregator() {
    aggregatorService.off('trades', this.onTrades)
    aggregatorService.off('alert', this.onAlert)
  }

  onSizeObserved() {
    cancelAnimationFrame(this.sizeFrame)

    this.sizeFrame = requestAnimationFrame(() => {
      const size = this.$el.clientWidth + 'x' + this.$el.clientHeight

      // first report (mount) or the chart already has this size
      if (!this.observedSize || size === this.observedSize) {
        this.observedSize = size
        return
      }

      this.observedSize = size
      this.onResize()
    })
  }

  onResize() {
    if (!this.chart) {
      return
    }

    this.chart.refreshChartDimensions()
    this.chart.updateFontSize()
    this.refreshAxisSize()
  }

  async refreshAxisSize() {
    if (!this.$refs.chartContainer) {
      return
    }

    await sleep(100)

    this.axis = this.chart.getAxisSize()
  }

  async toggleTimeframeDropdown(event, button) {
    button.isLoading = true
    await this.chart.toggleTimeframeDropdown(event)
    button.isLoading = false
  }

  restart() {
    this.chart.restart()
  }

  // favorite timeframes only select (the arrow opens the timeframes list)
  selectTimeframe(timeframe) {
    if (timeframe !== this.timeframe) {
      this.$store.dispatch(`${this.paneId}/setTimeframe`, timeframe)
    }
  }
}
</script>

<style lang="scss" scoped>
.pane-chart {
  font-family: $font-condensed;

  &__timeframe {
    $timeframe: &;
    // shown with the rest of the header (same rule as the pane name)
    opacity: 0.6;
    padding-inline: 0.25em;

    // current timeframe
    &.-current {
      opacity: 1;
      color: var(--theme-accent-base) !important;
      font-weight: 600;

      ~ #{$timeframe}-selector {
        opacity: 0.6;

        &:after {
          margin-inline: -0.25em;
        }

        &:hover {
          opacity: 1;
        }
      }
    }

    &:hover {
      opacity: 1;
    }
  }
}

.chart__container {
  position: relative;
  width: 100%;
  flex-grow: 1;
  // own stacking context so the price watermark (z-index -1) stays inside
  isolation: isolate;

  -webkit-touch-callout: none;
  -webkit-user-select: none;
  -moz-user-select: none;
  -ms-user-select: none;
  user-select: none;
}
</style>

<style lang="scss">
// price watermark (see chart.ts updatePriceWatermark), behind the chart,
// centered on the whole chart width including the price scale
.chart-price-watermark {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: -1;
  display: none;
  overflow: hidden;
  white-space: nowrap;
  pointer-events: none;
  font-weight: 600;
  line-height: 1;

  // placed by chart.ts placePriceWatermark (center or smart position)
  > span {
    position: absolute;
    transition: opacity 0.15s;
  }
}

// last price box: price + candle countdown (see priceLabel.ts), created
// outside of vue so not scoped
.chart-price-label {
  position: absolute;
  // same weight as the price label above it (drawn on the chart canvas)
  font-weight: normal;
  z-index: 3;
  box-sizing: border-box;
  text-align: center;
  // price, line break, countdown
  white-space: pre;
  overflow: hidden;
  pointer-events: none;
  font-variant-numeric: tabular-nums;

  // high / low prices (highLowLines.ts): under the live price
  &.-high-low {
    z-index: 2;
  }

  // hovered price: over the live price
  &.-crosshair {
    z-index: 4;
  }
}

// grid like the chart: plot | price axis, time axis under the plot (the
// bottom right corner stays empty)
.pane-chart__skeleton {
  position: absolute;
  inset: 2.5em 0.75em 0.75em 0.75em;
  display: grid;
  grid-template-columns: 1fr 3.5em;
  grid-template-rows: 1fr 0.75em;
  gap: 0.75em;
  z-index: 2;
  pointer-events: none;

  &-plot {
    position: relative;
    grid-column: 1;
    grid-row: 1;
    opacity: 0.6;
  }

  // gray candles (same color as the other placeholders)
  &-candles {
    position: absolute;
    inset: 12% 3% 12% 3%;
    display: flex;
    gap: 3px;
  }

  &-candle {
    position: relative;
    flex: 1;

    i {
      position: absolute;
      background-color: var(--theme-color-o20);
    }

    .-wick {
      left: 50%;
      width: 1px;
      transform: translateX(-50%);
    }

    .-body {
      left: 15%;
      right: 15%;
      border-radius: 1px;
    }
  }

  &-axis {
    display: flex;
    justify-content: space-around;

    &.-price {
      grid-column: 2;
      grid-row: 1;
      flex-direction: column;

      .skeleton {
        height: 0.75em;
      }
    }

    &.-time {
      grid-column: 1;
      grid-row: 2;
      align-items: center;

      .skeleton {
        width: 2.75em;
        height: 0.75em;
      }
    }
  }
}

.pane-chart__corner {
  position: absolute;
  right: 0;
  bottom: 0;
  // above the zones along the chart borders (layout unlocked)
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  opacity: 0.6;
  transition: opacity 0.2s;

  .pane-chart:hover & {
    opacity: 1;
  }
}

// live candle volume / liquidations, right of it
.pane-chart__live-label {
  position: absolute;
  z-index: 2;
  transform: translateY(-50%);
  font-family: var(--font-numbers);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  text-shadow:
    0 0 3px var(--theme-background-base),
    0 0 3px var(--theme-background-base);
  pointer-events: none;

  &.-left {
    transform: translate(-100%, -50%);
  }
}

// go to the latest candles: round, floating over the candles
.pane-chart__latest {
  position: absolute;
  // above the zones along the chart borders (layout unlocked)
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  border-radius: 50%;
  color: var(--theme-color-base);
  background-color: var(--theme-background-o75);
  backdrop-filter: var(--glass);
  border: 1px solid var(--border-soft);
  box-shadow: var(--shadow-soft);
  cursor: pointer;
  transition:
    color 0.15s,
    background-color 0.15s;

  svg {
    width: 1rem;
    height: 1rem;
  }

  &:hover {
    color: var(--theme-accent-color);
    background-color: var(--theme-accent-base);
    border-color: var(--theme-accent-base);
  }
}

.pane-chart-latest-enter-active,
.pane-chart-latest-leave-active {
  transition:
    opacity 0.2s ease-out,
    transform 0.2s ease-out;
}

.pane-chart-latest-enter,
.pane-chart-latest-leave-to {
  opacity: 0;
  transform: translateX(0.5rem);
}

.pane-chart__corner-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.375rem;
  height: 1.375rem;
  border-radius: var(--radius-sm);
  font-family: var(--font-numbers);
  font-size: 0.8125rem;
  font-weight: 700;
  line-height: 1;
  color: var(--theme-color-50);
  background-color: var(--theme-background-100);
  border: 1px solid var(--border-soft);
  cursor: pointer;

  &:hover {
    color: var(--theme-accent-base);
  }

  // the chart is on the latest candles / auto scaled
  &.-on {
    color: var(--theme-accent-color);
    background-color: var(--theme-accent-base);
    border-color: var(--theme-accent-base);
  }
}

// candle info under the header: small frosted card, numbers in the
// monospaced font, labels muted, values colored
.pane-chart__legend {
  position: absolute;
  top: 2rem;
  left: 0.5rem;
  // over the trades stream (z-index 4)
  z-index: 5;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  max-width: calc(100% - 6rem);
  padding: 0.375rem 0.625rem;
  border-radius: var(--radius);
  border: 1px solid var(--border-soft);
  background-color: var(--theme-background-o75);
  backdrop-filter: var(--glass);
  font-family: var(--font-numbers);
  font-size: var(--text-xs);
  line-height: 1.2;
  color: var(--theme-color-base);
  pointer-events: none;

  // no header above it ("Move header to bottom")
  #app.-chart-footer & {
    top: 0.5rem;
  }

  // ... but the action bar is at the top right of the screen: the candle
  // info of the chart under it stops before the bar, below it on small
  // screens
  #app.-chart-footer .vue-grid-item:not(.-edge-right):not(.-edge-top) &,
  #app.-chart-footer .vue-grid-item.-maximized & {
    @media screen and (min-width: 641px) {
      max-width: calc(100% - 1rem - var(--action-bar-inset-right, 5rem));
    }

    @media screen and (max-width: 640px) {
      top: calc(var(--action-bar-bottom, 0px) + 0.5rem);
    }
  }

  em {
    font-style: normal;
    margin-right: 0.25rem;
    color: var(--theme-color-50);
    font-family: inherit;
    pointer-events: all;
  }

  b {
    font-weight: 600;
  }

  i {
    margin: 0 0.125rem;
    color: var(--theme-color-50);
    font-style: normal;
  }

  .-up {
    color: var(--theme-buy-base);
  }

  .-down {
    color: var(--theme-sell-base);
  }

  .pane.-small & {
    display: none;
  }

  // phones: below the stats row
  @media screen and (max-width: 600px) {
    top: 3.25rem;
  }
}

.pane-chart__legend-row {
  display: flex;
  flex-wrap: wrap;
  column-gap: 0.75rem;
  row-gap: 0.125rem;
  white-space: nowrap;
}
</style>
