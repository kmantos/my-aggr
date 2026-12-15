import dialogService from '@/services/dialogService'
import store from '@/store'
import { createComponent, mountComponent } from '@/utils/helpers'
import { isTouchSupported } from '@/utils/touchevent'
import { LogicalRange, MouseEventParams } from 'lightweight-charts'
import Chart from './chart'
import AlertEventHandler from './controls/alertEventHandler'
import MeasurementEventHandler from './controls/measurementEventHandler'
import { DEFAULT_BAR_SPACING, MAX_ZOOM } from './options'
import { components, controlledCharts, syncCrosshair } from './common'
import iframeService from '@/services/iframeService'

export default class ChartControl {
  chart: Chart

  private onPanTimeout: number
  private lastCrosshairX: number
  private activeEvent: any
  private isSyncingCrosshairs: boolean
  // visible range before the last change (max zoom, see clampZoom)
  private lastRange: LogicalRange
  // zoom level shown in the middle of the chart while zooming
  private zoomLabel: HTMLDivElement
  private zoomLabelTimeout: number
  private lastBarSpacing: number

  private clickHandler: (event: MouseEvent | TouchEvent) => void
  private clearChartsCrosshairsHandler: (event: MouseEvent) => void
  private crosshairMoveHandler: (MouseEventParams) => void
  private onPanHandler: (MouseEventParams) => void
  private unsubscribeStore: () => void

  constructor(chart) {
    this.chart = chart
  }

  bindEvents() {
    this.subscribeStore()

    // bind pan
    this.onPanHandler = this.onPan.bind(this)
    this.chart.chartInstance
      .timeScale()
      .subscribeVisibleLogicalRangeChange(this.onPanHandler)
    const canvas = this.chart.chartElement

    // bind click (alerts, measurement)
    this.clickHandler = this.onClick.bind(this)
    canvas.addEventListener(
      isTouchSupported() ? 'touchstart' : 'mousedown',
      this.clickHandler
    )

    // bind crosshair
    this.crosshairMoveHandler = this.onCrosshairMove.bind(this)
    this.chart.chartInstance.subscribeCrosshairMove(this.crosshairMoveHandler)
    this.clearChartsCrosshairsHandler = this.clearChartsCrosshairs.bind(this)
    canvas.addEventListener('mouseleave', this.clearChartsCrosshairsHandler)

    controlledCharts.push(this.chart)
  }

  unbindEvents() {
    this.unsubscribeStore()

    clearTimeout(this.zoomLabelTimeout)

    if (this.zoomLabel) {
      this.zoomLabel.remove()
      this.zoomLabel = null
    }

    // unbind pan
    this.chart.chartInstance
      .timeScale()
      .unsubscribeVisibleLogicalRangeChange(this.onPan)

    // unbind click / context menu
    const canvas = this.chart.chartElement

    const clickEventName = isTouchSupported() ? 'touchstart' : 'mousedown'
    canvas.removeEventListener(clickEventName, this.clickHandler)
    this.clickHandler = null

    // unbind crosshair
    this.chart.chartInstance.unsubscribeCrosshairMove(this.crosshairMoveHandler)
    this.crosshairMoveHandler = null

    // remove from sync
    const index = controlledCharts.indexOf(this.chart)
    if (index !== -1) {
      controlledCharts.splice(index, 1)
    }
  }

  subscribeStore() {
    this.unsubscribeStore = store.subscribe(mutation => {
      switch (mutation.type) {
        case this.chart.paneId + '/FLAG_INDICATOR_AS_SAVED':
          this.chart.saveIndicatorPreview(mutation.payload)
          break
        case 'settings/SET_TIMEZONE_OFFSET':
          this.chart.setTimezoneOffset(store.state.settings.timezoneOffset)
          this.chart.clearChart()
          this.chart.renderAll()
          break
        case 'panes/SET_PANE_MARKETS':
          if (mutation.payload.id === this.chart.paneId) {
            this.chart.refreshMarkets()

            this.chart.clear()
            this.chart.fetch()
          }
          break
        case 'panes/SET_PANE_ZOOM':
          if (mutation.payload.id === this.chart.paneId) {
            this.chart.updateFontSize()
          }
          break
        case this.chart.paneId + '/SET_TIMEFRAME':
          this.chart.clear()
          this.chart.fetch()
          break
        case 'settings/TOGGLE_ALERTS_LABEL':
          this.chart.refreshMarkets()
          this.chart.refreshAllIndicatorAdapters()
          this.chart.renderAll()
          break
        case 'settings/TOGGLE_CHART_FLIP':
          this.chart.applyFlip()
          break
        case 'settings/TOGGLE_PRICE_WATERMARK':
        case 'settings/TOGGLE_SMART_PRICE_WATERMARK':
          this.chart.updatePriceWatermark(true)
          break
        case 'settings/SET_CHART_REFRESH_RATE':
          this.chart.clearQueue()
          this.chart.setupQueue()
          break
        case this.chart.paneId + '/SET_INDICATOR_OPTION':
          this.chart.setIndicatorOption(
            mutation.payload.id,
            mutation.payload.key,
            mutation.payload.value,
            mutation.payload.silent
          )
          break
        case this.chart.paneId + '/SET_PRICE_SCALE':
          if (mutation.payload.priceScale) {
            this.chart.refreshPriceScale(mutation.payload.id)
          }
          break
        case this.chart.paneId + '/SET_INDICATOR_SCRIPT':
          this.chart.rebuildIndicator(mutation.payload.id)
          break
        case this.chart.paneId + '/ADD_INDICATOR':
          if (this.chart.addIndicator(mutation.payload.id)) {
            this.chart.redrawIndicator(mutation.payload.id)
          }
          break
        case this.chart.paneId + '/UPDATE_INDICATOR_ORDER':
          this.chart.moveIndicator(
            mutation.payload.id,
            mutation.payload.position
          )
          break
        case this.chart.paneId + '/REMOVE_INDICATOR':
          this.chart.removeIndicator(mutation.payload)
          break
        case this.chart.paneId + '/TOGGLE_STREAM_PREFERENCE':
          if (
            mutation.payload === 'bubbles' &&
            !store.state[this.chart.paneId].bubbles &&
            this.chart.tradeBubbles
          ) {
            this.chart.tradeBubbles.clear()
          }
          break
        case 'app/SET_CALM':
          this.chart.dimIndicators()
          break
        case 'settings/TOGGLE_LARGE_HEADERS':
        case 'app/SET_HEADER_HIDDEN':
        case 'app/SET_FULLSCREEN':
        case 'settings/TOGGLE_MARKET_STATS':
          this.chart.refreshChartDimensions()
          break
      }
    })
  }

  onClick(event: MouseEvent | TouchEvent) {
    if (dialogService.hasDialogOpened) {
      return
    }

    if (
      dialogService.hasDialogOpened ||
      (event instanceof MouseEvent && event.button)
    ) {
      return
    }

    const previousEventBusy = this.activeEvent && this.activeEvent.isBusy

    if (event.shiftKey) {
      this.activeEvent = new MeasurementEventHandler(this.chart, event)
    } else {
      if (previousEventBusy) {
        return
      }

      this.activeEvent = new AlertEventHandler(this.chart, event)
    }
  }

  /**
   * TV chart mousemove event
   */
  onCrosshairMove(event: MouseEventParams) {
    if (!event || !event.point) {
      return
    }

    let change

    if (event.point && event.point.y) {
      const chartPrice = this.chart.getPrice()
      const priceApi = this.chart.getPriceApi()

      if (chartPrice && priceApi) {
        const crosshairPrice = priceApi.coordinateToPrice(event.point.y)
        change = (1 - crosshairPrice / chartPrice) * -1
      }
    }

    const params = {
      timestamp: event.time,
      change
    }

    syncCrosshair(params, this.chart.paneId)
    this.isSyncingCrosshairs = true

    if (iframeService) {
      iframeService.send('crosshair', params)
    }

    if (this.lastCrosshairX === event.point.x) {
      return
    }

    this.lastCrosshairX = event.point.x
  }

  /**
   * zoomed in past the max: back to the max zoom around the point that
   * stayed in place (pinch fingers, mouse), so zooming further does nothing
   * (setting the bar spacing would keep the right edge in place: the chart
   * would scroll)
   * @returns true when the visible range was changed
   */
  private clampZoom(range: LogicalRange) {
    const timeScale = this.chart.chartInstance.timeScale()
    const maxBarSpacing = MAX_ZOOM * DEFAULT_BAR_SPACING

    if (this.chart.getBarSpacing(range) <= maxBarSpacing + 0.01) {
      return false
    }

    // visible range = width / barSpacing - 1 bars
    const width = timeScale.width() / maxBarSpacing - 1
    const current = range.to - range.from
    const last = this.lastRange
    const previous = last ? last.to - last.from : current
    let anchor = (range.from + range.to) / 2

    // the point at the same place in the previous range and in this one
    if (last && Math.abs(previous - current) > 0.001) {
      anchor =
        (range.from * previous - last.from * current) / (previous - current)
    }

    const ratio = current ? (anchor - range.from) / current : 0.5
    const from = anchor - ratio * width

    timeScale.setVisibleLogicalRange({ from, to: from + width })

    return true
  }

  /**
   * zoomed in or out (not scrolled): the zoom level (same scale as the
   * chart settings zoom: x1 to x10) shows in the middle of the chart for a
   * moment
   */
  private showZoomLevel(range: LogicalRange) {
    const barSpacing = this.chart.getBarSpacing(range)
    const previous = this.lastBarSpacing

    this.lastBarSpacing = barSpacing

    if (!previous || Math.abs(barSpacing - previous) / previous < 0.001) {
      return
    }

    if (!this.zoomLabel) {
      this.zoomLabel = document.createElement('div')
      this.zoomLabel.className = 'chart-zoom-level'
      this.chart.chartElement.appendChild(this.zoomLabel)
    }

    const zoom = Math.round((barSpacing / DEFAULT_BAR_SPACING) * 10) / 10

    this.zoomLabel.textContent = '×' + zoom
    this.zoomLabel.classList.add('-visible')

    clearTimeout(this.zoomLabelTimeout)
    this.zoomLabelTimeout = window.setTimeout(() => {
      this.zoomLabel && this.zoomLabel.classList.remove('-visible')
    }, 800)
  }

  onPan(visibleLogicalRange) {
    if (!visibleLogicalRange) {
      return
    }

    // max zoom (lightweight-charts only has a min bar spacing option)
    if (this.clampZoom(visibleLogicalRange)) {
      return
    }

    this.lastRange = { ...visibleLogicalRange }
    this.showZoomLevel(visibleLogicalRange)

    if (this.chart.panPrevented || this.chart.isLoading) {
      return
    }

    if (this.onPanTimeout) {
      clearTimeout(this.onPanTimeout)
      this.onPanTimeout = null
    }

    this.onPanTimeout = setTimeout(() => {
      this.onPanTimeout = null

      if (!this.chart.chartInstance) {
        return
      }

      if (
        this.chart.type !== 'time' ||
        this.chart.chartCache.cacheRange.from === null
      ) {
        return
      }

      // get latest visible logical range
      visibleLogicalRange = this.chart.chartInstance
        .timeScale()
        .getVisibleLogicalRange()

      this.chart.fetchMore(visibleLogicalRange)
    }, 500) as unknown as number
  }

  clearChartsCrosshairs() {
    if (!this.isSyncingCrosshairs) {
      return
    }

    for (let i = 0; i < controlledCharts.length; i++) {
      controlledCharts[i].chartInstance.setCrosshair(null, null, null)
    }

    this.isSyncingCrosshairs = false
  }

  async toggleTimeframeDropdown(event) {
    const propsData = {
      value: event.currentTarget,
      paneId: this.chart.paneId
    }

    if (!components.timeframeDropdown) {
      const module = await import(`@/components/chart/TimeframeDropdown.vue`)
      components.timeframeDropdown = createComponent(module.default, propsData)

      mountComponent(components.timeframeDropdown)

      components.timeframeDropdown.$on('input', value => {
        components.timeframeDropdown.value = value
        pinPane(value)
      })
    } else {
      if (components.timeframeDropdown.value === event.currentTarget) {
        components.timeframeDropdown.value = null
      } else {
        components.timeframeDropdown.paneId = propsData.paneId
        components.timeframeDropdown.value = propsData.value
      }
    }

    pinPane(components.timeframeDropdown.value)
  }
}

// the pane's header stays visible (as when hovered) while its timeframe
// menu is open: the menu is outside the pane
let pinnedPane: HTMLElement = null

function pinPane(trigger: HTMLElement) {
  if (pinnedPane) {
    pinnedPane.classList.remove('-pinned')
    pinnedPane = null
  }

  const pane = trigger && trigger.closest ? trigger.closest('.pane') : null

  if (pane) {
    pane.classList.add('-pinned')
    pinnedPane = pane as HTMLElement
  }
}
