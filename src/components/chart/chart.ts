import store from '@/store'
import { getStatsRowEm, isStatsRowOnTop, STATS_ROW_EM } from '@/utils/statsRow'

import {
  Bar,
  IndicatorApi,
  IndicatorOption,
  IndicatorReference,
  LoadedIndicator,
  MarketsFilters,
  Renderer,
  TimeRange
} from './chart.d'

import {
  ALERT_LINE_COLOR,
  ALERT_LINE_DIM_OPACITY,
  ALERT_LINE_OPACITY,
  ALERT_LINE_STYLE,
  ALERT_LINE_WIDTH,
  IS_CAR_BROWSER,
  MAX_BARS_PER_CHUNKS
} from '@/utils/constants'
import {
  getHms,
  camelize,
  floorTimestampToTimeframe,
  isOddTimeframe,
  formatBytes,
  getDefaultFontFamily,
  sleep
} from '@/utils/helpers'
import { waitForStateMutation } from '@/utils/store'
import { joinRgba, splitColorCode } from '@/utils/colors'
import merge from 'lodash.merge'

import {
  DEFAULT_BAR_SPACING,
  MAX_ZOOM,
  MIN_ZOOM,
  defaultChartOptions,
  getChartBarSpacingOptions,
  getChartFontSize,
  getChartOptions,
  getSerieOptions
} from '@/components/chart/options'
import dialogService from '@/services/dialogService'
import { ChartPaneState, PriceScaleSettings } from '@/store/panesSettings/chart'
import aggregatorService from '@/services/aggregatorService'
import workspacesService from '@/services/workspacesService'
import { stripStablePair, marketDecimals } from '@/services/productsService'
import alertService, {
  MarketAlert,
  AlertEvent,
  AlertEventType
} from '@/services/alertService'
import historicalService, {
  HistoricalResponse
} from '@/services/historicalService'
import liquidationsService from '@/services/liquidationsService'

import seriesUtils from '@/components/chart/serieUtils'

import ChartCache, { Chunk } from '@/components/chart/cache'

import {
  createChart as createTVChart,
  BarData,
  HistogramData,
  ISeriesApi,
  LineData,
  PriceScaleOptions,
  IChartApi,
  MismatchDirection,
  Time
} from 'lightweight-charts'
import { Trade } from '@/types/types'
import ChartControl from './controls'
import grouping from './grouping'
import PriceLabel from './priceLabel'
import HighLowLines from './highLowLines'
import AlertHits from './alertHits'
import TradeBubbles from './tradeBubbles'
import AlertLabels from './alertLabels'
import {
  build,
  getBuildedIndicator,
  getRendererIndicatorData
} from './buildUtils'
import {
  PrependState,
  filterPrependedBars,
  getPrependBars,
  getPrependFromTickers,
  registerPrependFromHistorical
} from './prepend'
import {
  addLiquidationBars,
  cloneSourceBar,
  hasBarData,
  mergeBarsWithActiveBars,
  registerInitialBar,
  resetRendererBar
} from './bars'

// @todo: to split into 5 categories of things going on here
// + chart (create, configure, maintain, destroy)
// + indicators (all about indicators, scripting, and options)
// + ticker/engine (known as renderer, all about the developping data)
// + renderer (all about actual rendering)
// + helpers (utilities, exposed getters)
// spots of the background price ("Smart position"), in order of preference
type WatermarkPosition =
  | 'center'
  | 'top-left'
  | 'top-right'
  | 'center-left'
  | 'center-right'
  | 'bottom-left'
  | 'bottom-right'
// smart position spots, in order of preference (top left whenever the
// candles leave it free; never bottom left, center only with smart off)
// series other than the price candles while the chart is calm (fullscreen)
const DIMMED_OPACITY = 0.3

// charts restarted once after their first bars load (see
// scheduleOpeningRestart): only the ones there when the app opened
let openingPanes: Set<string> = null
const openingRestarted = new Set<string>()
const OPENING_RESTART_DELAY = 3000

const WATERMARK_POSITIONS: WatermarkPosition[] = [
  'top-left',
  'top-right',
  'bottom-right'
]

// pane header height in em (1.5x with "Car mode"), none while
// it's faded out in fullscreen (the chart takes its space)
function getHeaderEm() {
  if (store.state.app.headerHidden) {
    return 0
  }

  return 1.375 * (store.state.settings.largeHeaders ? 1.5 : 1)
}

// "Chart header at the bottom": the header is a footer right above the time
// axis, the candles stay above it (bottom scale margin)
function isHeaderAtBottom() {
  return !!store.state.settings.chartHeaderAtBottom
}

export default class Chart {
  paneId: string

  chartCache: ChartCache
  chartControl: ChartControl
  priceLabel: PriceLabel
  highLowLines: HighLowLines
  alertHits: AlertHits
  tradeBubbles: TradeBubbles
  alertLabels: AlertLabels
  chartInstance: IChartApi
  chartElement: HTMLElement
  loadedIndicators: LoadedIndicator[] = []
  panPrevented: boolean
  activeRenderer: Renderer
  renderedRange: TimeRange = { from: null, to: null }
  marketsFilters: MarketsFilters = {}
  marketsIndexes: string[] = []
  mainIndex: string
  timezoneOffset = 0
  timeframe: number
  isOddTimeframe: boolean
  type: 'time' | 'tick' | 'bps' | 'vol'
  priceScales: string[] = []
  isLoading = false
  // skeleton in Chart.vue until the first bars are drawn
  hasData = false
  onDataChange: (hasData: boolean) => void = null
  // first history being fetched (until the chart's visible range is filled):
  // loader in Chart.vue
  filling = false
  onFillingChange: (filling: boolean) => void = null
  private fillingTimeout: number
  hasReachedEnd = false
  isPrepending = false
  isSyncingCrosshair = false
  prepend: PrependState = {
    bars: {},
    time: null
  }

  private activeChunk: Chunk
  private queuedTrades: Trade[] = []
  private historicalMarkets: string[]
  private seriesIndicatorsMap: { [serieId: string]: IndicatorReference } = {}
  private previousLogicalRange: string
  private axis: { top: number; left: number; right: number; time: number } = {
    top: 0,
    left: 0,
    right: 0,
    time: 0
  }

  private _releaseQueueInterval: number
  private _releasePanTimeout: number
  private _queueHandler = this.releaseQueue.bind(this)
  private _refreshDecimalsHandler = this.refreshAutoDecimals.bind(this)
  private _promiseOfMarkets: Promise<void>
  private _promiseOfMarketsRender: Promise<void>
  private _priceIndicatorId: string
  private _priceApi: IndicatorApi
  private _priceWatermark: string = null
  private _priceWatermarkElement: HTMLElement = null
  private _priceWatermarkText: HTMLElement = null
  // smart position: where the background price sits, last collision check
  private _priceWatermarkPosition: WatermarkPosition = WATERMARK_POSITIONS[0]
  private _priceWatermarkChecked = 0
  private _priceWatermarkFade: number = null
  private _openingRestartTimeout: number = null
  private _alertsRendered: boolean
  private _timeToRecycle: number
  private _recycleTimeout: number

  constructor(id: string, chartElement: HTMLElement) {
    this.paneId = id
    this.chartElement = chartElement

    // the charts there when the app opened (the first one built)
    if (!openingPanes) {
      openingPanes = new Set(Object.keys(store.state.panes.panes))
    }

    // @todo: refactor as abstract
    this.chartCache = new ChartCache()

    this.initialize()
  }

  initialize() {
    this.createChart()
    this.setupQueue()
    this.setupRecycle()
    this.setTimeframe(store.state[this.paneId].timeframe)
    this.setTimezoneOffset(store.state.settings.timezoneOffset)
    this.refreshMarkets()
    this.fetch()

    aggregatorService.on('decimals', this._refreshDecimalsHandler)
  }

  /**
   * update markets filters / main index when pane's markets changes
   */
  async refreshMarkets() {
    if (!store.state.app.isExchangesReady) {
      // exchanges are still loading (probably fetching products)
      // we need to call this again once fully loaded
      if (!this._promiseOfMarkets) {
        this._promiseOfMarkets = waitForStateMutation(
          state => state.app.isExchangesReady
        ).then(this.refreshMarkets.bind(this))
      } else {
        return this._promiseOfMarkets
      }
    } else if (this._promiseOfMarkets) {
      this._promiseOfMarkets = null
    }

    const markets: string[] = store.state.panes.panes[this.paneId].markets
    const marketsIndexes: { [index: string]: number } = {}
    const marketsFilters: any = {}

    for (const marketKey of markets) {
      const [exchange] = marketKey.split(':')
      const market = store.state.panes.marketsListeners[marketKey]

      let localPair = marketKey

      if (market) {
        localPair = stripStablePair(market.local)
      }

      // build up markets
      marketsFilters[marketKey] = !!store.state.exchanges[exchange]

      // find main pair
      if (!marketsIndexes[localPair]) {
        marketsIndexes[localPair] = 0
      }
      marketsIndexes[localPair]++
    }

    this.marketsFilters = marketsFilters
    this.marketsIndexes = Object.keys(marketsIndexes)
    this.historicalMarkets =
      historicalService.filterOutUnavailableMarkets(markets)
    this.isPrepending = this.marketsIndexes.length > 1 || this.type !== 'time'
    this.mainIndex = this.marketsIndexes
      .reduce((acc, index) => {
        acc.push({
          index,
          count: this.marketsIndexes[index]
        })

        return acc
      }, [])
      .sort((a, b) => b.count - a.count)[0]?.index

    this.resetPriceScales()
    this.refreshAutoDecimals()

    filterPrependedBars(this.prepend, this.marketsFilters)

    if (this.isPrepending) {
      getPrependFromTickers(this.prepend, this.marketsFilters)
    }
  }

  /**
   * set timeframe to chart model
   * @param timeframe
   */
  setTimeframe(timeframe) {
    const modifier = timeframe[timeframe.length - 1]
    if (modifier === 't') {
      this.type = 'tick'
    } else if (modifier === 'b') {
      this.type = 'bps'
    } else if (modifier === 'v') {
      this.type = 'vol'
    } else {
      this.type = 'time'
    }

    this.timeframe = parseFloat(timeframe)
    this.isOddTimeframe = isOddTimeframe(this.timeframe)
    this.previousLogicalRange = null
  }

  /**
   * cache timezone offset
   * @param offset in ms
   */
  setTimezoneOffset(offset: number) {
    const originalTimezoneOffset = this.timezoneOffset

    this.timezoneOffset = offset / 1000

    const change = this.timezoneOffset - originalTimezoneOffset

    if (this.activeRenderer) {
      this.activeRenderer.localTimestamp += change
    }
  }

  /**
   * create Lightweight Charts instance and render pane's indicators
   */
  createChart() {
    console.log(`[chart/${this.paneId}/controller] create chart`)

    const chartOptions = merge(
      getChartOptions(defaultChartOptions, this.paneId),
      getChartBarSpacingOptions(this.paneId, this.chartElement.clientWidth)
    )

    this.chartInstance = createTVChart(
      this.chartElement,
      chartOptions
    ) as IChartApi

    // price watermark: page element behind the chart, centered on the whole
    // chart width (candles + price scale), see updatePriceWatermark
    this._priceWatermarkElement = document.createElement('div')
    this._priceWatermarkElement.className = 'chart-price-watermark'
    this._priceWatermarkText = document.createElement('span')
    this._priceWatermarkElement.appendChild(this._priceWatermarkText)
    this.chartElement.appendChild(this._priceWatermarkElement)
    this._priceWatermarkPosition = WATERMARK_POSITIONS[0]

    // panning / zooming moves the candles under the background price
    this.chartInstance
      .timeScale()
      .subscribeVisibleLogicalRangeChange(() => this.placePriceWatermark())

    this.addPaneIndicators()
    this.updateFontSize()
    this.updatePriceWatermark(true)

    if (!this.chartControl) {
      this.chartControl = new ChartControl(this)
    }
    this.chartControl.bindEvents()

    if (!this.alertLabels) {
      this.alertLabels = new AlertLabels(this)
    }

    if (!this.priceLabel) {
      this.priceLabel = new PriceLabel(this)
    }
    this.priceLabel.attach()

    if (!this.highLowLines) {
      this.highLowLines = new HighLowLines(this)
    }
    this.highLowLines.attach()

    if (!this.alertHits) {
      this.alertHits = new AlertHits(this)
    }

    if (!this.tradeBubbles) {
      this.tradeBubbles = new TradeBubbles(this)
    }
  }

  /**
   * remove series, destroy this.chartInstance and cancel related events
   */
  removeChart() {
    console.log(`[chart/${this.paneId}/controller] remove chart`)

    if (this.priceLabel) {
      this.priceLabel.detach()
    }

    if (this.alertLabels) {
      this.alertLabels.detach()
    }

    if (this.highLowLines) {
      this.highLowLines.detach()
    }

    if (this.alertHits) {
      this.alertHits.clear()
    }

    if (this.tradeBubbles) {
      this.tradeBubbles.clear()
    }

    this.chartControl.unbindEvents()

    this.priceScales.splice(0, this.priceScales.length)

    while (this.loadedIndicators.length) {
      this.removeIndicator(this.loadedIndicators[0])
    }

    if (!this.chartInstance) {
      return
    }

    this.chartInstance = null
    this.chartElement.innerHTML = ''
    clearTimeout(this._priceWatermarkFade)
    this._priceWatermarkElement = null
    this._priceWatermarkText = null
    this._priceWatermark = null
  }

  /**
   * get active indicator by id
   * @returns {LoadedIndicator} serie
   */
  getLoadedIndicator(id: string): LoadedIndicator {
    for (let i = 0; i < this.loadedIndicators.length; i++) {
      if (this.loadedIndicators[i].id === id) {
        return this.loadedIndicators[i]
      }
    }
  }

  /**
   * set indicator option by key
   * @param {string} id serie id
   * @param {string} key option key
   * @param {any} value serie id
   */
  setIndicatorOption(id, key, value, silent = false) {
    const indicator = this.getLoadedIndicator(id)

    if (!indicator) {
      return
    }

    indicator.options[key] = value

    if (silent) {
      return
    }

    if (key === 'visible') {
      this.toggleIndicatorVisibility(indicator, value)

      return
    } else if (key === 'priceFormat') {
      if (value.auto) {
        setTimeout(() => this.refreshAutoDecimals(null, id))
      }
    }

    // indicators' last values: drawn by priceLabel.ts (middle of their
    // scale), never by the chart
    if (key === 'lastValueVisible') {
      return
    }

    for (let i = 0; i < indicator.apis.length; i++) {
      indicator.apis[i].applyOptions({
        [key]: key === 'scaleMargins' ? this.toChartMargins(value) : value
      })
    }

    if (key === 'priceScaleId') {
      this.ensurePriceScale(indicator.options)
    }

    if (indicator.model.options[key] && indicator.model.options[key].rebuild) {
      this.refreshIndicatorAdapter(indicator, this.activeRenderer)
      this.redrawIndicator(id)
    } else if (this.optionRequiresRedraw(key)) {
      this.redrawIndicator(id)
    }
  }

  toggleIndicatorVisibility(indicator: LoadedIndicator, value: boolean) {
    if (!value) {
      this.removeIndicatorSeries(indicator)
    } else {
      if (!indicator.model) {
        this.prepareIndicator(indicator)
      } else {
        this.createIndicatorSeries(indicator)
      }
      this.redrawIndicator(indicator.id)
    }
  }

  /**
   * return true if option change require complete redraw, false otherwise
   * @param key option key
   * @returns
   */
  optionRequiresRedraw(key: string) {
    const redrawOptions =
      /upColor|downColor|wickDownColor|wickUpColor|borderDownColor|borderUpColor|compositeOperation|src|priceScaleId/i

    if (redrawOptions.test(key)) {
      return true
    }

    const noRedrawOptions = /color|priceFormat|linetype|width|style/i

    if (noRedrawOptions.test(key)) {
      return false
    }

    return true
  }

  /**
   * rebuild the whole serie
   * @param {string} id serie id
   */
  rebuildIndicator(id) {
    this.removeIndicator(this.getLoadedIndicator(id))

    if (this.addIndicator(id)) {
      this.redrawIndicator(id)
    }
  }

  /**
   * get id(s) of indicators used in anoter indicator
   * @param {LoadedIndicator} indicator
   * @returns {string[]} id of indicators
   */
  getReferencedIndicators(indicator: LoadedIndicator) {
    return indicator.model.references
      .slice()
      .map(a => a.indicatorId)
      .filter((t, index, self) => self.indexOf(t) === index)
  }

  /**
   * redraw one specific indicator (and the series it depends on)
   * @param {string} indicatorId
   * @param {number?} from timestamp
   * @param {number?} to timestamp
   */
  redrawIndicator(indicatorId: string, from?: number, to?: number) {
    const indicator = this.getLoadedIndicator(indicatorId)

    this.clearIndicatorSeries(indicator)

    let bars = []

    for (const chunk of this.chartCache.chunks) {
      if (from || to) {
        bars = bars.concat(
          chunk.bars.filter(
            bar => (!from || bar.time >= from) && (!to || bar.time < to)
          )
        )
      } else {
        bars = bars.concat(chunk.bars)
      }
    }

    this.renderBars(bars, indicatorId)
  }

  /**
   * just a extention of Lightweight Charts getVisibleRange but using timezone offset from the settings
   * @returns
   */
  getVisibleRange() {
    const visibleRange = this.chartInstance
      .timeScale()
      .getVisibleRange() as TimeRange

    if (!visibleRange) {
      return visibleRange
    }

    visibleRange.from -= this.timezoneOffset
    visibleRange.to -= this.timezoneOffset

    return visibleRange
  }

  /**
   * add all pane's indicators
   */
  addPaneIndicators() {
    for (const id of store.state[this.paneId].indicatorOrder) {
      this.addIndicator(id)
    }
  }

  /**
   * update chart font using pane zoom option
   */
  updateFontSize() {
    if (!this.chartElement) {
      return
    }

    const baseFontSize = getChartFontSize(this.paneId)

    this.chartInstance.applyOptions({
      layout: {
        fontSize: baseFontSize
      }
    })

    if (this._priceWatermarkElement) {
      // PC / laptop 100px, car screens (detected car browsers, or wide but
      // short displays like 853x336) 70px, phones (same breakpoint as the
      // mobile layout) 47px
      const isCarScreen =
        IS_CAR_BROWSER || (window.innerWidth >= 768 && window.innerHeight < 500)
      const isPhone = window.innerWidth < 768
      const watermarkFontSize = isCarScreen ? 70 : isPhone ? 47 : 100

      this._priceWatermarkElement.style.fontSize = watermarkFontSize + 'px'
    }
  }

  /**
   * big faded price in the middle of the chart (behind the candles)
   * @param force re-apply watermark options even if the price didn't change
   */
  updatePriceWatermark(force?: boolean) {
    if (!this.chartInstance) {
      return
    }

    let text = ''
    const price = this.getLastPrice()

    if (price !== null) {
      // whole number (59500), but keep decimals for low priced markets
      text =
        Math.abs(price) >= 100
          ? Math.round(price).toString()
          : this.getPriceApi().priceFormatter().format(price)
    }

    if (!force && text === this._priceWatermark) {
      // same text, but the candles may have grown into it
      this.placePriceWatermark()
      return
    }

    this._priceWatermark = text

    // warm off-white (#FAF9F5) at 50% (dark background)
    const color = 'rgba(250, 249, 245, 0.5)'

    const element = this._priceWatermarkElement

    if (!element) {
      return
    }

    this._priceWatermarkText.textContent = text
    element.style.display =
      text && store.state.settings.showPriceWatermark !== false
        ? 'flex'
        : 'none'
    element.style.color = color
    element.style.fontFamily = getDefaultFontFamily()
    // vertically centered on the candles area (above the time scale)
    element.style.bottom = this.chartInstance.timeScale().height() + 'px'

    this.placePriceWatermark(true)
  }

  /**
   * price of the last candle (the big price in the background), markets far
   * from the others left out
   */
  getLastPrice(): number {
    const api = this.getPriceApi()

    if (!api) {
      return null
    }

    const bar = api.dataByIndex(
      Number.MAX_SAFE_INTEGER,
      MismatchDirection.NearestLeft
    ) as any
    const price = bar && (typeof bar.close === 'number' ? bar.close : bar.value)

    return typeof price === 'number' ? price : null
  }

  /**
   * background price box (relative to the candles area) at a position
   */
  /**
   * px of the chart covered at the top and bottom by the header and the
   * stats row (things drawn over the chart stay out of them)
   */
  getOverlayInsets() {
    const zoom = store.state.panes.panes[this.paneId].zoom || 1
    const px = 16 * zoom
    const header = getHeaderEm() * px
    const stats = getStatsRowEm() * px
    const statsOnTop = isStatsRowOnTop() ? STATS_ROW_EM * px : 0

    return isHeaderAtBottom()
      ? { top: statsOnTop, bottom: header + stats }
      : { top: header + stats, bottom: 0 }
  }

  /**
   * current candle on screen (px, candles area), for the big trades' pills
   * under it (tradeBubbles.ts): its x, high and low, and the room around
   * (not over the price scale, the header or the stats row)
   */
  getLastCandlePlacement() {
    const api = this.getPriceApi()

    if (!api || !this.chartInstance) {
      return null
    }

    const bar = api.dataByIndex(
      Number.MAX_SAFE_INTEGER,
      MismatchDirection.NearestLeft
    ) as any

    if (!bar) {
      return null
    }

    const timeScale = this.chartInstance.timeScale()
    const scaleWidth = this.chartInstance.priceScale('right').width() || 0
    const insets = this.getOverlayInsets()
    const margin = 4
    const left = margin
    const right = this.chartElement.clientWidth - scaleWidth - margin
    const top = insets.top + margin
    const bottom =
      this.chartElement.clientHeight -
      timeScale.height() -
      insets.bottom -
      margin
    const high = typeof bar.high === 'number' ? bar.high : bar.value
    const low = typeof bar.low === 'number' ? bar.low : bar.value
    const x = timeScale.timeToCoordinate(bar.time)
    const highY = api.priceToCoordinate(high)
    const lowY = api.priceToCoordinate(low)
    const fontSize =
      (this._priceWatermarkElement &&
        parseFloat(this._priceWatermarkElement.style.fontSize)) ||
      100

    return {
      // scrolled away: kept at the edge
      x: x === null ? right : Math.min(right, Math.max(left, x)),
      high: highY === null ? top : highY,
      low: lowY === null ? bottom : lowY,
      left,
      right,
      top,
      bottom,
      fontSize: Math.max(13, Math.round(fontSize * 0.17))
    }
  }

  getPriceWatermarkBox(position: WatermarkPosition) {
    const text = this._priceWatermarkText
    const width = text.offsetWidth
    const height = text.offsetHeight
    const areaHeight = this._priceWatermarkElement.clientHeight
    const fullWidth = this._priceWatermarkElement.clientWidth
    // off center: inside the candles (not over the price scale), above the
    // header when it's at the bottom
    const scaleWidth = this.chartInstance.priceScale('right').width() || 0
    const margin = 8
    const zoom = store.state.panes.panes[this.paneId].zoom || 1
    // the stats row (phones, "Car mode"): under the header, or above the
    // footer; floating over the top in "Car mode" fullscreen
    const row = getStatsRowEm() * zoom * 16
    const top =
      margin +
      (isStatsRowOnTop() ? STATS_ROW_EM * zoom * 16 : 0) +
      (isHeaderAtBottom() ? 0 : row)
    let bottom = areaHeight - margin
    const header = getHeaderEm() * zoom * 16

    if (isHeaderAtBottom()) {
      bottom -= header + row
    }

    const [vertical, horizontal] =
      position === 'center' ? ['center', 'center'] : position.split('-')

    const x =
      horizontal === 'left'
        ? margin
        : horizontal === 'right'
          ? fullWidth - scaleWidth - width - margin
          : (fullWidth - width) / 2
    const y =
      vertical === 'top'
        ? top
        : vertical === 'bottom'
          ? bottom - height
          : (top + bottom - height) / 2

    return { x, y, width, height }
  }

  /**
   * number of visible candles (bodies and wicks) touching a box
   */
  countPriceWatermarkOverlap(box: {
    x: number
    y: number
    width: number
    height: number
  }) {
    const api = this.getPriceApi()
    const timeScale = this.chartInstance.timeScale()
    const range = timeScale.getVisibleLogicalRange()

    if (!api || !range) {
      return 0
    }

    const halfBar = (timeScale.options().barSpacing || 6) / 2
    let count = 0

    for (
      let index = Math.max(0, Math.floor(range.from));
      index <= Math.ceil(range.to);
      index++
    ) {
      const bar = api.dataByIndex(index) as any

      if (!bar) {
        continue
      }

      const x = timeScale.logicalToCoordinate(index as any)

      if (x === null || x + halfBar < box.x || x - halfBar > box.x + box.width) {
        continue
      }

      const high = typeof bar.high === 'number' ? bar.high : bar.value
      const low = typeof bar.low === 'number' ? bar.low : bar.value

      if (typeof high !== 'number') {
        continue
      }

      const yHigh = api.priceToCoordinate(high)
      const yLow = api.priceToCoordinate(low)

      if (yHigh === null || yLow === null) {
        continue
      }

      const top = Math.min(yHigh, yLow)
      const bottom = Math.max(yHigh, yLow)

      if (bottom >= box.y && top <= box.y + box.height) {
        count++
      }
    }

    return count
  }

  /**
   * "Smart position" of the background price: top left, or top right then
   * bottom right when candles are under it (fade), back to the top left once
   * it is free again
   * @param force check now (not throttled)
   */
  placePriceWatermark(force?: boolean) {
    const element = this._priceWatermarkElement
    const text = this._priceWatermarkText

    if (!element || !text || element.style.display === 'none') {
      return
    }

    const smart = store.state.settings.smartPriceWatermark !== false
    let position = smart ? this._priceWatermarkPosition : 'center'
    const now = Date.now()

    if (smart && WATERMARK_POSITIONS.indexOf(position) === -1) {
      // smart just turned on: placed again from the top left
      position = WATERMARK_POSITIONS[0]
      force = true
    }

    if (smart && (force || now - this._priceWatermarkChecked > 500)) {
      this._priceWatermarkChecked = now

      // first spot (in order of preference) with no candles under it, else
      // the one with the fewest (staying where it is on a tie)
      let best = position
      let bestCount = this.countPriceWatermarkOverlap(
        this.getPriceWatermarkBox(position)
      )

      for (const candidate of WATERMARK_POSITIONS) {
        const count =
          candidate === position
            ? bestCount
            : this.countPriceWatermarkOverlap(
                this.getPriceWatermarkBox(candidate)
              )

        if (!count) {
          best = candidate
          bestCount = 0
          break
        }

        if (count < bestCount) {
          best = candidate
          bestCount = count
        }
      }

      position = best
    }

    const box = this.getPriceWatermarkBox(position)

    if (position === this._priceWatermarkPosition) {
      if (this._priceWatermarkFade === null) {
        text.style.left = box.x + 'px'
        text.style.top = box.y + 'px'
      }

      return
    }

    // fade out, move, fade in
    this._priceWatermarkPosition = position
    clearTimeout(this._priceWatermarkFade)
    text.style.opacity = '0'

    this._priceWatermarkFade = window.setTimeout(() => {
      this._priceWatermarkFade = null

      if (!this._priceWatermarkText) {
        return
      }

      const target = this.getPriceWatermarkBox(this._priceWatermarkPosition)
      text.style.left = target.x + 'px'
      text.style.top = target.y + 'px'
      text.style.opacity = '1'
    }, 150)
  }

  /**
   * create indicator and register associated series
   * @param {string} indicatorId indicator id
   */
  addIndicator(id, dependencyDepth?: number) {
    if (this.getLoadedIndicator(id)) {
      return true
    }

    if (dependencyDepth > 5) {
      return false
    }

    // get indicator name, script, options ...
    const indicatorSettings = store.state[this.paneId].indicators[id]
    const indicatorOptions = indicatorSettings.options || {}

    console.debug(`[chart/${this.paneId}/addIndicator] adding ${id}`)

    const indicator: LoadedIndicator = {
      id,
      libraryId: indicatorSettings.libraryId || id,
      options: {
        ...JSON.parse(JSON.stringify(indicatorOptions)),
        priceScaleId: indicatorOptions.priceScaleId || 'right'
      },
      script: indicatorSettings.script,
      model: null,
      adapter: null,
      apis: []
    }

    // build indicator
    try {
      this.prepareIndicator(indicator)
    } catch (error) {
      // handle dependency issue (resolveDependency adds required indicator(s) then try add this one again)
      if (
        error.status === 'indicator-required' &&
        !this.resolveDependency(
          indicator.id,
          error.serieId,
          dependencyDepth || 0
        )
      ) {
        dialogService.confirm({
          title: 'Referenced indicator',
          message: `The <code class="-filled">${indicator.libraryId}</code> indicator you added requires the <code class="-filled">$${error.serieId}</code> series, but it was not located among the added indicators.`,
          html: true,
          cancel: false
        })
      }

      if (!error.status && !dialogService.isDialogOpened('indicator')) {
        dialogService.openIndicator(this.paneId, indicator.id)
      }

      return false
    }

    // build complete
    this.loadedIndicators.push(indicator)

    return true
  }

  resolveDependency(
    originalIndicatorId: string,
    missingSerieId: string,
    dependencyDepth: number
  ) {
    // serie was not found in active indicators
    // first we loop through pane indicators, maybe order of add is incorrect
    const indicators = (store.state[this.paneId] as ChartPaneState).indicators

    for (const otherIndicatorId in indicators) {
      if (
        otherIndicatorId === originalIndicatorId ||
        !indicators[otherIndicatorId].series
      ) {
        continue
      }

      if (indicators[otherIndicatorId].series.indexOf(missingSerieId) !== -1) {
        // found missing indicator
        // add missing indicator (otherIndicatorId) that seems to contain the missing serie (missingSerieId)
        if (this.addIndicator(otherIndicatorId, dependencyDepth + 1)) {
          if (dependencyDepth === 0) {
            // finaly add original indicator
            this.addIndicator(originalIndicatorId, dependencyDepth + 1)
          }

          return true
        } else {
          return false
          // too many dependencies
        }
      }
    }

    if (indicators[missingSerieId]) {
      if (
        this.addIndicator(indicators[missingSerieId].id, dependencyDepth + 1)
      ) {
        if (dependencyDepth === 0) {
          this.addIndicator(originalIndicatorId, dependencyDepth + 1)
        }

        return true
      }
    }

    return false
  }

  /**
   * build indicator and create own series instances from Lightweight Charts
   * @param indicator
   */
  prepareIndicator(indicator: LoadedIndicator) {
    try {
      const result = build(indicator, this.seriesIndicatorsMap)
      if (store.state[this.paneId].indicatorsErrors[indicator.id]) {
        store.commit(this.paneId + '/SET_INDICATOR_ERROR', {
          id: indicator.id,
          error: null
        })
      }

      indicator.model = result
      indicator.options = Object.keys(result.options).reduce((acc, key) => {
        acc[key] =
          typeof indicator.options[key] !== 'undefined'
            ? indicator.options[key]
            : result.options[key].default
        return acc
      }, indicator.options)

      store.commit(this.paneId + '/SET_INDICATOR_OPTIONS_DEFINITIONS', {
        id: indicator.id,
        optionsDefinitions: result.options
      })

      if (indicator.options.visible !== false) {
        this.createIndicatorSeries(indicator)
      }
    } catch (error) {
      if (indicator.options.visible !== false) {
        console.error(
          `[chart/${this.paneId}/prepareIndicator] transpilation failed`
        )
        console.error(`\t->`, error)

        store.commit(this.paneId + '/SET_INDICATOR_ERROR', {
          id: indicator.id,
          error: error.message
        })
      }

      throw error
    }
  }

  /**
   * attach indicator copy of indicator model (incl. states of variables and functions)
   * @param {LoadedIndicator} indicator
   * @param {Renderer} renderer
   * @returns
   */
  bindIndicator(indicator: LoadedIndicator, renderer: Renderer) {
    if (
      !renderer ||
      typeof renderer.indicators[indicator.id] !== 'undefined' ||
      !indicator.model
    ) {
      return
    }

    renderer.indicators[indicator.id] = getRendererIndicatorData(indicator)
    renderer.minLength = Object.values(renderer.indicators).reduce(
      (acc, indicator) => acc + indicator.minLength || 0,
      0
    )

    if (!this.activeRenderer || renderer === this.activeRenderer) {
      // update indicator series with plotoptions
      for (
        let i = 0;
        i < renderer.indicators[indicator.id].plotsOptions.length;
        i++
      ) {
        indicator.apis[i].applyOptions(
          renderer.indicators[indicator.id].plotsOptions[i]
        )
      }

      // create function ready to calculate (& render) everything for this indicator
      this.refreshIndicatorAdapter(indicator, renderer)
    }

    this.prepareRendererForIndicators(indicator, renderer)

    return indicator
  }

  refreshIndicatorAdapter(indicator: LoadedIndicator, renderer) {
    try {
      indicator.adapter = getBuildedIndicator(
        indicator.model,
        this.marketsFilters,
        indicator.options
      )
    } catch (error) {
      this.unbindIndicator(indicator, renderer)

      throw error
    }
  }

  refreshAllIndicatorAdapters() {
    for (const indicator of this.loadedIndicators) {
      this.refreshIndicatorAdapter(indicator, this.activeRenderer)
    }
  }

  /**
   * detach serie from renderer
   * @param {LoadedIndicator} indicator
   * @param {Renderer} renderer
   */
  unbindIndicator(indicator, renderer) {
    if (!renderer || typeof renderer.indicators[indicator.id] === 'undefined') {
      return
    }

    delete renderer.indicators[indicator.id]
  }

  ensurePriceScale(serieOptions: IndicatorOption) {
    const { priceScaleId, scaleMargins } = serieOptions
    if (this.priceScales.indexOf(priceScaleId) === -1) {
      // register pricescale
      this.priceScales.push(priceScaleId)
    }

    let priceScale: PriceScaleOptions | any =
      store.state[this.paneId].priceScales[priceScaleId]

    if (
      !priceScale ||
      (scaleMargins &&
        (!priceScale.scaleMargins ||
          scaleMargins.top !== priceScale.scaleMargins.top ||
          scaleMargins.bottom !== priceScale.scaleMargins.bottom))
    ) {
      if (!priceScale) {
        // create default price scale
        priceScale = {}
      }

      if (scaleMargins) {
        // use indicator priceScale
        priceScale.scaleMargins = scaleMargins
      } else {
        priceScale.scaleMargins = {
          top: 0.1,
          bottom: 0.2
        }
      }

      // save it
      store.commit(this.paneId + '/SET_PRICE_SCALE', {
        id: priceScaleId,
        priceScale
      })
    }

    this.refreshPriceScale(priceScaleId)
  }

  resetPriceScales() {
    for (let i = 0; i < this.priceScales.length; i++) {
      try {
        this.chartInstance.priceScale(this.priceScales[i]).applyOptions({
          autoScale: true
        })
      } catch (error) {
        // priceScale might not exist with this id anymore
      }
    }
  }

  /**
   * deactivate indicator and remove it from chart controller
   * @param {LoadedIndicator} indicator
   */
  removeIndicator(indicator: LoadedIndicator) {
    if (typeof indicator === 'string') {
      indicator = this.getLoadedIndicator(indicator)
    }

    if (!indicator) {
      return
    }

    this.removeIndicatorSeries(indicator)

    // remove from active series model
    this.loadedIndicators.splice(this.loadedIndicators.indexOf(indicator), 1)
  }

  moveIndicator(indicatorId, position) {
    const currentIndex = this.loadedIndicators.findIndex(
      indicator => indicator.id === indicatorId
    )
    if (currentIndex === -1) {
      console.warn(
        `[${this.paneId}/moveIndicator] indicator with ID ${indicatorId} not found in loadedIndicators`
      )
      return
    }

    const [indicatorToMove] = this.loadedIndicators.splice(currentIndex, 1)

    const newPosition = Math.min(position, this.loadedIndicators.length)
    this.loadedIndicators.splice(newPosition, 0, indicatorToMove)

    for (const indicator of this.loadedIndicators) {
      this.removeIndicatorSeries(indicator)
    }
    for (const indicator of this.loadedIndicators) {
      this.createIndicatorSeries(indicator)
    }
    this.renderAll()
  }

  /**
   * clear all rendered data on chart (empty the chart)
   */
  clearChart(triggerPan?: boolean) {
    console.debug(
      `[chart/${this.paneId}/controller] clear chart (all series emptyed)`
    )

    if (!triggerPan) {
      this.preventPan()
    }

    for (const indicator of this.loadedIndicators) {
      this.clearIndicatorSeries(indicator)
    }

    this._alertsRendered = false
    this.renderedRange.from = this.renderedRange.to = null
  }

  /**
   * remove active renderer and incoming data
   * only use when chart indicators are cleared
   */
  clearData() {
    console.log(`[chart/${this.paneId}/controller] clear data`)

    this.activeRenderer = null
    this.activeChunk = null
    this.queuedTrades.splice(0, this.queuedTrades.length)
  }

  /**
   * Remove chart price lines (of given indicators if passed)
   * @param indicatorsIds
   */
  clearPriceLines(indicatorsIds?: string[]) {
    for (let i = 0; i < this.loadedIndicators.length; i++) {
      if (
        indicatorsIds &&
        indicatorsIds.indexOf(this.loadedIndicators[i].id) === -1
      ) {
        continue
      }

      if (this._priceIndicatorId === this.loadedIndicators[i].id) {
        this._alertsRendered = false
        this.highLowLines && this.highLowLines.forget()
      }

      for (let j = 0; j < this.loadedIndicators[i].apis.length; j++) {
        this.loadedIndicators[i].apis[j].removeAllPriceLines()
      }
    }
  }

  /**
   * fresh start : clear cache, renderer and rendered series on chart
   */
  clear() {
    console.log(`[chart/${this.paneId}/controller] clear`)

    this.setHasData(false)

    this.chartCache.clear()
    this.clearData()
    this.clearChart()
    this.hasReachedEnd = false
    this.setTimeframe(store.state[this.paneId].timeframe)
  }

  getActiveChunk() {
    if (
      !this.activeChunk &&
      this.chartCache.cacheRange.to === this.activeRenderer.timestamp
    ) {
      this.activeChunk =
        this.chartCache.chunks[this.chartCache.chunks.length - 1]
      this.activeChunk.active = true
    } else {
      if (this.activeChunk) {
        this.activeChunk.active = false
      }
      this.activeChunk = this.chartCache.saveChunk({
        from: this.activeRenderer.timestamp,
        to: this.activeRenderer.timestamp,
        active: true,
        rendered: true,
        bars: []
      })
    }

    return this.activeChunk
  }

  /**
   * clear everything
   */
  destroy() {
    console.log(`[chart/${this.paneId}/controller] destroy`)

    clearTimeout(this._openingRestartTimeout)
    this._openingRestartTimeout = null

    this.chartCache.clear()
    this.clearData()
    this.clearChart()
    this.removeChart()
    this.clearQueue()
    this.clearRecycle()

    aggregatorService.off('decimals', this._refreshDecimalsHandler)
  }

  /**
   * @param {LoadedIndicator} indicator indicator owning series
   */
  clearIndicatorSeries(indicator: LoadedIndicator) {
    if (indicator.id === this._priceIndicatorId) {
      this._priceIndicatorId = null
      this._priceApi = null
      this.highLowLines && this.highLowLines.forget()
    }

    for (let i = 0; i < indicator.apis.length; i++) {
      indicator.apis[i].removeAllPriceLines()
      indicator.apis[i].setData([])
    }
  }

  /**
   * start queuing next trades
   */
  setupQueue() {
    if (this._releaseQueueInterval) {
      return
    }

    if (!store.state.settings.chartRefreshRate) {
      this._releaseQueueInterval = requestAnimationFrame(this._queueHandler)
      return
    }

    console.debug(
      `[chart/${this.paneId}/controller] setup queue (${getHms(
        store.state.settings.chartRefreshRate
      )})`
    )

    this._releaseQueueInterval = setInterval(
      this._queueHandler,
      store.state.settings.chartRefreshRate
    ) as unknown as number
  }

  /**
   * release queue and stop queuing next trades (stops all timers handling realtime data)
   * called when chart refresh rate changes (followed by setupQueue with new refresh rate)
   */
  clearQueue() {
    if (!this._releaseQueueInterval) {
      return
    }

    clearInterval(this._releaseQueueInterval)
    cancelAnimationFrame(this._releaseQueueInterval)
    delete this._releaseQueueInterval

    this.releaseQueue()
  }

  /**
   * pull trades from queue and render them immediately
   */
  releaseQueue() {
    if (!this.queuedTrades.length) {
      return
    }

    try {
      this.renderRealtimeTrades(this.queuedTrades)
    } catch (error) {
      console.log(error)
    } finally {
      this.queuedTrades.splice(0, this.queuedTrades.length)
    }
  }

  /**
   * push a set of trades to queue in order to render them later
   * @param {Trades[]} trades
   */
  queueTrades(trades) {
    Array.prototype.push.apply(this.queuedTrades, trades)

    if (!store.state.settings.chartRefreshRate) {
      this._releaseQueueInterval = requestAnimationFrame(this._queueHandler)
    }
  }

  /**
   * take a set of trades, group them into bars while using activeRenderer for reference and render them
   * also cache finished bar
   * @param {Trade[]} trades trades to render
   */
  renderRealtimeTrades(trades) {
    if (!trades.length) {
      return
    }

    let redrawAll = false

    for (let i = 0; i < trades.length; i++) {
      const trade = trades[i]
      const identifier = trade.exchange + ':' + trade.pair

      if (typeof this.marketsFilters[identifier] === 'undefined') {
        continue
      }

      let timestamp
      if (this.activeRenderer) {
        timestamp = grouping[this.activeRenderer.type]({
          renderer: this.activeRenderer,
          timeframe: this.timeframe,
          trade,
          isOdd: this.isOddTimeframe,
          marketsFilters: this.marketsFilters
        })
      } else {
        timestamp = trade.timestamp / 1000
      }

      if (!this.activeRenderer || this.activeRenderer.timestamp < timestamp) {
        if (this.activeRenderer) {
          if (
            !this.activeChunk ||
            (this.activeChunk.to < this.activeRenderer.timestamp &&
              this.activeChunk.bars.length >= MAX_BARS_PER_CHUNKS)
          ) {
            // ensure active chunk is created and ready to receive bars
            this.getActiveChunk()
          }

          if (!this.activeRenderer.bar.empty) {
            this.updateBar(this.activeRenderer)
          }

          // feed activeChunk with active bar exchange snapshot
          for (const source in this.activeRenderer.sources) {
            if (hasBarData(this.activeRenderer.sources[source])) {
              this.activeChunk.bars.push(
                cloneSourceBar(
                  this.activeRenderer.sources[source],
                  this.activeRenderer.timestamp
                )
              )
            }
          }

          this.activeChunk.to = this.chartCache.cacheRange.to =
            this.activeRenderer.timestamp

          if (this.renderedRange.to < this.activeRenderer.timestamp) {
            this.renderedRange.to = this.activeRenderer.timestamp
          }

          this.nextBar(timestamp, this.activeRenderer)
        } else {
          this.activeRenderer = this.createRenderer(timestamp)
        }
      }

      if (trade.timestamp) {
        this.activeRenderer.lastTradeTimestamp = trade.timestamp / 1000
      }

      if (
        !this.activeRenderer.sources[identifier] ||
        typeof this.activeRenderer.sources[identifier].pair === 'undefined'
      ) {
        registerInitialBar(
          this.activeRenderer,
          identifier,
          trade.pair,
          trade.exchange,
          +trade.price,
          this.marketsFilters[identifier],
          this.isPrepending && this.prepend
        )
        redrawAll = true
      }

      const isActive = this.marketsFilters[identifier]

      if (trade.liquidation) {
        this.activeRenderer.sources[identifier]['l' + trade.side] +=
          trade.amount

        this.activeRenderer.bar.empty = false

        if (isActive) {
          this.activeRenderer.bar['l' + trade.side] += trade.amount
        }

        continue
      }

      this.activeRenderer.sources[identifier].close = +trade.price

      if (this.activeRenderer.sources[identifier].empty) {
        this.activeRenderer.sources[identifier].open =
          this.activeRenderer.sources[identifier].high =
          this.activeRenderer.sources[identifier].low =
            this.activeRenderer.sources[identifier].close
      } else {
        this.activeRenderer.sources[identifier].high = Math.max(
          this.activeRenderer.sources[identifier].high,
          this.activeRenderer.sources[identifier].close
        )
        this.activeRenderer.sources[identifier].low = Math.min(
          this.activeRenderer.sources[identifier].low,
          this.activeRenderer.sources[identifier].close
        )
      }

      this.activeRenderer.sources[identifier]['c' + trade.side] += trade.count
      this.activeRenderer.sources[identifier]['v' + trade.side] += trade.amount

      this.activeRenderer.sources[identifier].empty = false

      if (isActive) {
        this.activeRenderer.bar['v' + trade.side] += trade.amount
        this.activeRenderer.bar['c' + trade.side] += trade.count

        this.activeRenderer.bar.empty = false
      }
    }

    if (!this.activeRenderer || this.activeRenderer.bar.empty || redrawAll) {
      if (redrawAll) {
        this.renderAll()
      }
      return
    }

    this.updateBar(this.activeRenderer)

    if (this.renderedRange.to < this.activeRenderer.timestamp) {
      this.renderedRange.to = this.activeRenderer.timestamp
    }
  }

  /**
   * then render indicatorsIds (or all if not specified) from new set of bars
   * this replace data of series, erasing current data on chart
   * if no indicatorsId is specified, all indicators on chart are rendered from start to finish
   * then merge indicator's states from temporary renderer used to render all thoses bars into activeRenderer
   *
   * @param {Bar[]} bars
   * @param {string} indicatorId
   * @param {boolean} silent
   */
  renderBars(bars: Bar[], indicatorId, silent?: boolean) {
    mergeBarsWithActiveBars(bars, this.activeRenderer)

    if (!bars.length) {
      return
    }

    const {
      barCount,
      from,
      to,
      temporaryRenderer,
      computedSeries,
      indicatorsIds
    } = this.computeBars(bars, indicatorId)

    this.clearPriceLines(indicatorsIds)

    if (this.activeRenderer) {
      this.activeRenderer.bar = {
        ...temporaryRenderer.bar,
        close: this.activeRenderer.bar.close
      }
      for (const id in temporaryRenderer.indicators) {
        this.activeRenderer.indicators[id] = temporaryRenderer.indicators[id]
      }
      for (const id in temporaryRenderer.sources) {
        this.activeRenderer.sources[id] = temporaryRenderer.sources[id]
      }
    } else {
      this.activeRenderer = temporaryRenderer
    }

    this.replaceData(computedSeries, silent)

    setTimeout(this.renderAlerts.bind(this))

    if (!indicatorsIds || !indicatorsIds.length) {
      if (this.activeRenderer) {
        this.activeRenderer.length = barCount
      }
      if (!bars.length) {
        this.renderedRange.from = this.renderedRange.to = null
      } else {
        this.renderedRange.from = from
        this.renderedRange.to = to
      }
    }
  }

  computeBars(bars, indicatorId?) {
    let indicatorsIds
    let drawReferences = false

    if (indicatorId) {
      const indicator = this.getLoadedIndicator(indicatorId)
      if (
        indicator.options.priceScaleId === 'left' ||
        indicator.options.priceScaleId === 'right'
      ) {
        drawReferences = true
      }
      indicatorsIds = [...this.getReferencedIndicators(indicator), indicatorId]
    }

    const computedSeries = {}
    let from = null
    let to = null

    // new renderer (will replace activeRenderer)
    let temporaryRenderer: Renderer

    let barCount = 0

    for (let i = 0; i <= bars.length; i++) {
      const bar = bars[i]

      if (
        !bar ||
        !temporaryRenderer ||
        bar.time > temporaryRenderer.timestamp
      ) {
        if (temporaryRenderer) {
          if (from === null) {
            from = temporaryRenderer.timestamp
          }

          to = temporaryRenderer.timestamp

          const computedBar = this.computeBar(temporaryRenderer, indicatorsIds)

          for (const id in computedBar) {
            if (
              !drawReferences &&
              indicatorsIds &&
              indicatorId !== id &&
              indicatorsIds.indexOf(id) !== -1
            ) {
              continue
            }

            if (typeof computedSeries[id] === 'undefined') {
              computedSeries[id] = []
            }

            computedSeries[id].push(computedBar[id])
          }
        }

        if (!bar) {
          break
        }

        barCount++

        if (temporaryRenderer) {
          this.nextBar(bar.time, temporaryRenderer)
        } else {
          temporaryRenderer = this.createRenderer(
            bar.time || this.activeRenderer.timestamp,
            indicatorsIds
          )
        }
      }

      const marketKey = bar.exchange + ':' + bar.pair

      const isActive = this.marketsFilters[marketKey]

      if (isActive && (!bar.empty || bar.lbuy || bar.lsell)) {
        temporaryRenderer.bar.empty = false
        temporaryRenderer.bar.vbuy += bar.vbuy
        temporaryRenderer.bar.vsell += bar.vsell
        temporaryRenderer.bar.cbuy += bar.cbuy
        temporaryRenderer.bar.csell += bar.csell
        temporaryRenderer.bar.lbuy += bar.lbuy
        temporaryRenderer.bar.lsell += bar.lsell
      }

      temporaryRenderer.sources[marketKey] = cloneSourceBar(bar)
      // only liquidations so far: its first trade still sets the open price
      temporaryRenderer.sources[marketKey].empty = bar.empty === true
      temporaryRenderer.sources[marketKey].active = isActive
    }

    return {
      from,
      to,
      barCount,
      temporaryRenderer,
      computedSeries,
      indicatorsIds
    }
  }

  removeIndicatorSeries(indicator: LoadedIndicator) {
    if (this.chartInstance) {
      // remove from chart instance (derender)
      for (let i = 0; i < indicator.apis.length; i++) {
        this.chartInstance.removeSeries(indicator.apis[i])
        delete this.seriesIndicatorsMap[indicator.apis[i].id]
        indicator.apis.splice(i--, 1)
      }
    }
    // unbind from activebar (remove serie meta data like sma memory etc)
    this.unbindIndicator(indicator, this.activeRenderer)

    const isPriceScaleDead =
      typeof this.loadedIndicators.find(
        i =>
          i.id !== indicator.id &&
          i.options.visible !== false &&
          i.options.priceScaleId === indicator.options.priceScaleId
      ) === 'undefined'

    if (isPriceScaleDead) {
      this.priceScales.splice(
        this.priceScales.indexOf(indicator.options.priceScaleId),
        1
      )
    }
  }

  createIndicatorSeries(indicator: LoadedIndicator) {
    if (!indicator.model) {
      return
    }

    const series = []

    const priceScale =
      store.state[this.paneId].priceScales[indicator.options.priceScaleId]

    for (let i = 0; i < indicator.model.plots.length; i++) {
      const plot = indicator.model.plots[i]
      const apiMethodName = camelize('add-' + plot.type + '-series')
      const serieOptions = getSerieOptions(
        indicator,
        indicator.model.plots[i],
        priceScale
      )
      const api = this.chartInstance[apiMethodName](
        getSerieOptions(indicator, indicator.model.plots[i])
      ) as IndicatorApi

      api.id = plot.id

      this.seriesIndicatorsMap[plot.id] = {
        indicatorId: indicator.id,
        plotIndex: i,
        plotType: plot.type
      }
      series.push(plot.id)

      indicator.apis.push(api)

      if (store.state.app.calm) {
        this.dimIndicators()
      }

      this.ensurePriceScale(serieOptions)
    }

    store.commit(this.paneId + '/SET_INDICATOR_SERIES', {
      id: indicator.id,
      series
    })

    // attach indicator to active renderer
    this.bindIndicator(indicator, this.activeRenderer)
  }

  /**
   * scale margins are saved relative to the area free of the chart header;
   * when the header is at the bottom (over the chart), they are shifted
   * above it here, and clear of the stats row ("Car mode")
   */
  toChartMargins(margins: { top: number; bottom: number }) {
    const row = getStatsRowEm()

    if (!margins || (!isHeaderAtBottom() && !row)) {
      return margins
    }

    const zoom = store.state.panes.panes[this.paneId].zoom || 1
    // the candles area (above the time axis); the footer is over its bottom
    const height =
      this.chartElement.clientHeight -
      (this.chartInstance ? this.chartInstance.timeScale().height() || 0 : 0)

    if (height <= 0) {
      return margins
    }

    // same header height as refreshChartDimensions; the stats row under
    // the header (top), or above the footer (bottom)
    const footer = isHeaderAtBottom() ? getHeaderEm() + row : 0
    const top = Math.min(
      0.5,
      (isHeaderAtBottom() ? 0 : row * zoom * 16) / height
    )
    const bottom = Math.min(0.5, (footer * zoom * 16) / height)
    const area = 1 - top - bottom

    return {
      top: top + margins.top * area,
      bottom: bottom + margins.bottom * area
    }
  }

  refreshAllPriceScales() {
    for (const priceScaleId of this.priceScales) {
      if (store.state[this.paneId].priceScales[priceScaleId]) {
        this.refreshPriceScale(priceScaleId)
      }
    }
  }

  refreshPriceScale(priceScaleId: string) {
    const priceScale: PriceScaleSettings =
      store.state[this.paneId].priceScales[priceScaleId]
    this.chartInstance.priceScale(priceScaleId).applyOptions({
      scaleMargins: this.toChartMargins(priceScale.scaleMargins),
      mode: priceScale.mode
    })
  }

  /**
   * disable "fetch on pan" until current operation (serie.update / serie.setData) is finished
   */
  preventPan() {
    if (this.panPrevented) {
      return
    }

    const delay = 100

    if (typeof this._releasePanTimeout !== 'undefined') {
      clearTimeout(this._releasePanTimeout)
    }

    this.panPrevented = true

    this._releasePanTimeout = window.setTimeout(() => {
      this.panPrevented = false
    }, delay)
  }

  /**
   * Renders all chunks
   */
  async renderAll(triggerPan?: boolean) {
    if (!this.chartInstance) {
      return
    }

    if (this._promiseOfMarkets) {
      if (!this._promiseOfMarketsRender) {
        this._promiseOfMarketsRender = this._promiseOfMarkets.then(() => {
          this._promiseOfMarketsRender = null
          this.renderAll(true)
        })
      }

      return this._promiseOfMarketsRender
    }

    const scrollPosition = this.chartInstance.timeScale().scrollPosition()
    this.clearChart(triggerPan)
    this.renderBars(
      this.chartCache.chunks.length
        ? this.chartCache.chunks.reduce(
            (bars, chunk) => bars.concat(chunk.bars),
            []
          )
        : [],
      null,
      !triggerPan
    )

    if (scrollPosition) {
      this.chartInstance.timeScale().scrollToPosition(scrollPosition, false)
    }

    this.updatePriceWatermark()
  }

  async renderAlerts() {
    if (this._alertsRendered) {
      return
    }

    const api = this.getPriceApi()

    if (!api) {
      return
    }

    for (const index of this.marketsIndexes) {
      const alerts = await alertService.getAlerts(index)
      for (let i = 0; i < alerts.length; i++) {
        // triggered alerts are only listed in the Alerts tab, after their
        // 5 minutes of hit effects
        if (!alerts[i].triggered) {
          this.renderAlert(alerts[i], api)
        } else if (AlertHits.isRecent(alerts[i])) {
          this.renderAlert(alerts[i], api)
          this.alertHits.add(alerts[i])
        }
      }
    }

    this._alertsRendered = true
  }

  onAlert({ timestamp, price, market, type, newPrice }: AlertEvent) {
    if (this.marketsIndexes.indexOf(market) === -1) {
      return
    }

    const existingAlert = alertService.alerts[market].find(
      a => a.price === price
    )

    const api = this.getPriceApi()

    if (!api) {
      return
    }

    const timeScale = this.chartInstance.timeScale()
    let index
    if (timeScale && timestamp) {
      index = timeScale.coordinateToLogical(
        timeScale.timeToCoordinate(timestamp as Time)
      )
    }

    const priceline = api.getPriceLine(newPrice || price, index)

    if (type === AlertEventType.DISMISSED) {
      if (this.alertHits) {
        this.alertHits.finish(market, price)
      }
      return
    }

    if (type !== AlertEventType.TRIGGERED && this.alertHits) {
      this.alertHits.remove(market, price)
    }

    switch (type) {
      case AlertEventType.DELETED:
        if (priceline) {
          api.removePriceLine(priceline)
        }
        break

      case AlertEventType.UPDATED:
        if (priceline) {
          api.removePriceLine(priceline)
        }

        this.renderAlert(
          {
            ...existingAlert,
            price: newPrice
          },
          api
        )
        break

      case AlertEventType.TRIGGERED:
        // the line stays for its hit effects, then shatters (alertHits.ts)
        if (this.alertHits && AlertHits.isRecent(existingAlert)) {
          this.alertHits.add(existingAlert)
        } else if (priceline) {
          api.removePriceLine(priceline)
        }
        break

      case AlertEventType.CREATED:
        if (priceline) {
          api.removePriceLine(priceline)
        }

        this.renderAlert(
          {
            timestamp,
            price,
            market
          },
          api,
          ALERT_LINE_DIM_OPACITY
        )
        break

      case AlertEventType.ACTIVATED:
        if (priceline) {
          api.removePriceLine(priceline)
        }

        this.renderAlert(existingAlert, api)
        break

      case AlertEventType.DEACTIVATED:
        if (priceline) {
          api.removePriceLine(priceline)
        }

        this.renderAlert(existingAlert, api, ALERT_LINE_DIM_OPACITY)
        break
    }
  }

  renderAlert(alert: MarketAlert, api: ISeriesApi<any>, opacity?: number) {
    if (!api) {
      return
    }

    const showLabel = store.state.settings.showAlertsLabel
    let title = ''

    if (showLabel && alert.message && alert.message.length < 3) {
      title = alert.message
    }

    const colorRgb = splitColorCode(ALERT_LINE_COLOR)
    colorRgb[3] = (colorRgb[3] || 1) * (opacity || ALERT_LINE_OPACITY)
    const color = joinRgba(colorRgb)

    return api.createPriceLine({
      market: alert.market,
      message: alert.message,
      // no start index: the line spans the whole chart
      price: alert.price,
      lineWidth: ALERT_LINE_WIDTH,
      lineStyle: ALERT_LINE_STYLE,
      color,
      title: title.length ? title : null,
      // its price is drawn by alertLabels.ts, stacked with the other labels
      axisLabelVisible: false
    } as any)
  }

  /**
   * replace whole chart with a set of computed series bars
   * @param {Bar[]} seriesData Lightweight Charts formated series
   */
  setFilling(filling: boolean) {
    clearTimeout(this.fillingTimeout)

    // never stuck (slow / silent exchange)
    if (filling) {
      this.fillingTimeout = window.setTimeout(
        () => this.setFilling(false),
        20000
      )
    }

    if (this.filling !== filling) {
      this.filling = filling

      if (this.onFillingChange) {
        this.onFillingChange(filling)
      }
    }
  }

  setHasData(hasData: boolean) {
    if (this.hasData !== hasData) {
      this.hasData = hasData

      if (this.onDataChange) {
        this.onDataChange(hasData)
      }
    }
  }

  replaceData(
    seriesData: {
      [id: string]: (LineData | BarData | HistogramData)[]
    },
    silent?: boolean
  ) {
    if (Object.values(seriesData).some(serie => serie && serie.length)) {
      this.setHasData(true)
    }

    if (silent) {
      this.preventPan()
    }

    for (let i = this.loadedIndicators.length - 1; i >= 0; i--) {
      if (this.loadedIndicators[i].options.visible === false) {
        continue
      }

      for (let j = 0; j < this.loadedIndicators[i].apis.length; j++) {
        const serieId = this.loadedIndicators[i].apis[j].id
        if (seriesData[serieId]) {
          try {
            this.loadedIndicators[i].apis[j].setData(seriesData[serieId])
          } catch (error) {
            store.commit(this.paneId + '/SET_INDICATOR_ERROR', {
              id: this.loadedIndicators[i].id,
              error: error.message
            })

            this.setIndicatorOption(
              this.loadedIndicators[i].id,
              'visible',
              false
            )
          }
        }
      }
    }
  }

  /**
   * excecute indicators, updating chart series with renderer's data
   * @param renderer
   */
  updateBar(renderer: Renderer) {
    this.preventPan()
    this.setHasData(true)

    const toUpdate = []

    for (let i = 0; i < this.loadedIndicators.length; i++) {
      if (this.loadedIndicators[i].options.visible === false) {
        continue
      }

      const indicator = this.loadedIndicators[i]
      const serieData = renderer.indicators[indicator.id]

      this.loadedIndicators[i].adapter(
        renderer,
        serieData.functions,
        serieData.variables,
        indicator.apis,
        indicator.options,
        seriesUtils
      )

      if (serieData.canRender) {
        for (let j = 0; j < indicator.apis.length; j++) {
          const point = renderer.series[indicator.apis[j].id]
          if (point && !point.rendered) {
            if (
              (indicator.model.plots[j].type === 'line' && !point.value) ||
              (indicator.model.plots[j].type === 'histogram' && !point.value) ||
              ((indicator.model.plots[j].type === 'cloudarea' ||
                indicator.model.plots[j].type === 'brokenarea') &&
                point.lowerValue === null) ||
              (indicator.model.plots[j].type === 'histogram' && !point.value)
            ) {
              continue
            }
            toUpdate.push([indicator.apis[j], point])
          }
        }
      }
    }

    for (let i = 0; i < toUpdate.length; i++) {
      toUpdate[i][0].update(toUpdate[i][1])
      toUpdate[i][1].rendered = true
    }

    this.updatePriceWatermark()
  }

  /**
   * excecute indicators with renderer's data, and return series points
   * @param {Renderer} renderer
   * @param {string[]} indicatorsIds id of indicators to execute (all indicators calculated if null)
   * @returns series points
   */
  computeBar(
    renderer: Renderer,
    indicatorsIds?: string[]
  ): { [serieId: string]: any } {
    const points = {}
    renderer.series = {}

    for (let i = 0; i < this.loadedIndicators.length; i++) {
      if (
        (indicatorsIds &&
          indicatorsIds.indexOf(this.loadedIndicators[i].id) === -1) ||
        this.loadedIndicators[i].options.visible === false
      ) {
        continue
      }

      const indicator = this.loadedIndicators[i]
      const serieData = renderer.indicators[indicator.id]

      try {
        indicator.adapter(
          renderer,
          serieData.functions,
          serieData.variables,
          indicator.apis,
          indicator.options,
          seriesUtils
        )
      } catch (error) {
        console.error(
          `[chart/${this.paneId}/computeBar] execution failed\n\t->`,
          error
        )

        store.commit(this.paneId + '/SET_INDICATOR_ERROR', {
          id: indicator.id,
          error: error.message
        })

        throw new Error('execution failed')
      }

      for (let j = 0; j < indicator.apis.length; j++) {
        const point = renderer.series[indicator.apis[j].id]

        if (
          !point ||
          (typeof point.value !== 'undefined' && point.value === null) ||
          (typeof point.lowerValue !== 'undefined' &&
            point.lowerValue === null) ||
          (indicator.model.plots[j] &&
            indicator.model.plots[j].type === 'histogram' &&
            point.value === 0)
        ) {
          continue
        }
        points[indicator.apis[j].id] = point
      }
    }

    return points
  }

  /**
   * volumes, trade counts and liquidations of the candle at that time, summed
   * over the chart's active markets (latest candle: the live totals)
   */
  getCandleTotals(time?: number) {
    const totals = { vbuy: 0, vsell: 0, cbuy: 0, csell: 0, lbuy: 0, lsell: 0 }
    const keys = Object.keys(totals)

    if (
      this.activeRenderer &&
      (typeof time !== 'number' || time >= this.activeRenderer.timestamp)
    ) {
      for (const key of keys) {
        totals[key] = this.activeRenderer.bar[key] || 0
      }

      return totals
    }

    for (const chunk of this.chartCache.chunks) {
      if (time < chunk.from || time > chunk.to) {
        continue
      }

      for (const bar of chunk.bars) {
        // (past liquidations bars are empty: liquidations only)
        if (
          bar.time !== time ||
          !this.marketsFilters[bar.exchange + ':' + bar.pair]
        ) {
          continue
        }

        for (const key of keys) {
          totals[key] += bar[key] || 0
        }
      }
    }

    return totals
  }

  /**
   * fullscreen calm (no activity for 5s): every series but the price
   * candles dimmed (volume, liquidations...), back when it wakes up
   */
  dimIndicators() {
    const priceApi = this.getPriceApi()
    const opacity = store.state.app.calm ? DIMMED_OPACITY : 1

    for (const indicator of this.loadedIndicators) {
      for (const api of indicator.apis) {
        if (api !== priceApi && (api.options() as any).opacity !== opacity) {
          api.applyOptions({ opacity } as any)
        }
      }
    }
  }

  getPriceApi() {
    if (this._priceApi) {
      return this._priceApi
    }

    const price = this.loadedIndicators.find(
      a => a.id === 'price' || a.libraryId === 'price'
    )

    if (price && price.options.visible !== false) {
      this._priceIndicatorId = price.id
      this._priceApi = price.apis[0]
      return this._priceApi
    }

    for (let i = 0; i < this.loadedIndicators.length; i++) {
      for (let j = 0; j < this.loadedIndicators[i].apis.length; j++) {
        const api = this.loadedIndicators[i].apis[j]

        if (api.options().priceScaleId === 'right') {
          this._priceIndicatorId = this.loadedIndicators[i].id
          this._priceApi = api

          return this._priceApi
        }
      }
    }
  }

  /**
   * Create empty renderer
   * this is called on first realtime trade or when indicator(s) are rendered from start to finish
   * @param {number} firstBarTimestamp  - create at time
   * @param {string[]} indicatorsIds    - id of indicators to bind (if null all indicators are binded)
   * @return {Renderer}
   */
  createRenderer(
    firstBarTimestamp: number,
    indicatorsIds?: string[]
  ): Renderer {
    firstBarTimestamp = floorTimestampToTimeframe(
      firstBarTimestamp,
      this.timeframe
    )

    const renderer: Renderer = {
      timestamp: firstBarTimestamp,
      localTimestamp: firstBarTimestamp + this.timezoneOffset,
      timeframe: this.timeframe,
      minLength: 0,
      type: this.type,
      length: 1,
      indicators: {},
      sources: {},
      series: {},
      bar: {
        vbuy: 0,
        vsell: 0,
        cbuy: 0,
        csell: 0,
        lbuy: 0,
        lsell: 0,
        empty: true
      }
    }

    if (this.isPrepending) {
      const prependBars = getPrependBars(this.prepend, firstBarTimestamp)

      for (const market in prependBars) {
        renderer.sources[market] = {
          ...prependBars[market],
          active: this.marketsFilters[market]
        }
      }
    }

    this.loadedIndicators = this.loadedIndicators.sort((a, b) => {
      const referencesA = a.model ? a.model.references.length : 0
      const referencesB = b.model ? b.model.references.length : 0
      return referencesA - referencesB
    })

    for (const indicator of this.loadedIndicators) {
      if (
        (indicatorsIds && indicatorsIds.indexOf(indicator.id) === -1) ||
        indicator.options.visible === false
      ) {
        continue
      }

      this.bindIndicator(indicator, renderer)
    }

    return renderer
  }

  /**
   * prepare renderer for next bar
   * @param {number} timestamp timestamp of the next bar
   * @param {Renderer?} renderer bar to use as reference
   */
  nextBar(timestamp, renderer?: Renderer) {
    this.incrementRendererBar(renderer)
    resetRendererBar(renderer)

    renderer.timestamp = timestamp
    renderer.localTimestamp = timestamp + this.timezoneOffset
  }

  /**
   * increment bar (1 timeframe forward)
   * @param {Renderer} bar bar to clear for next timestamp
   */
  incrementRendererBar(renderer: Renderer) {
    renderer.length++
    renderer.timestamp += renderer.timeframe
    renderer.localTimestamp += renderer.timeframe
    renderer.price = null

    for (let i = 0; i < this.loadedIndicators.length; i++) {
      const rendererSerieData = renderer.indicators[this.loadedIndicators[i].id]

      if (!rendererSerieData) {
        continue
      }

      rendererSerieData.canRender =
        renderer.length >= rendererSerieData.minLength

      for (let f = 0; f < rendererSerieData.functions.length; f++) {
        const instruction = rendererSerieData.functions[f]

        if (typeof seriesUtils[instruction.name].next === 'function') {
          seriesUtils[instruction.name].next(instruction)
        }
      }

      for (let v = 0; v < rendererSerieData.variables.length; v++) {
        const instruction = rendererSerieData.variables[v]

        if (instruction.length > 1) {
          instruction.state.unshift(instruction.state[0])

          if (instruction.state.length > instruction.length) {
            instruction.state.pop()
          }
        }
      }
    }
  }

  prepareRendererForIndicators(indicator: LoadedIndicator, renderer: Renderer) {
    let markets = Object.keys(indicator.model.markets)

    if (indicator.model.sources.length) {
      markets = Object.keys(this.marketsFilters)
        .concat(markets)
        .filter((t, index, self) => self.indexOf(t) === index)
    }

    for (let j = 0; j < markets.length; j++) {
      if (!renderer.sources[markets[j]]) {
        renderer.sources[markets[j]] = {
          open: null,
          high: null,
          low: null,
          close: null
        }
      }

      let keys = indicator.model.markets[markets[j]] || []

      if (indicator.model.sources.length) {
        keys = indicator.model.sources
          .map(a => a.prop)
          .concat(keys)
          .filter((t, index, self) => self.indexOf(t) === index)
      }

      if (keys.length) {
        for (let k = 0; k < keys.length; k++) {
          if (
            typeof renderer.sources[markets[j]][keys[k]] === 'undefined' &&
            keys[k] !== 'open' &&
            keys[k] !== 'high' &&
            keys[k] !== 'low' &&
            keys[k] !== 'close'
          ) {
            renderer.sources[markets[j]][keys[k]] = 0
          }
        }
      }
    }
  }

  refreshAutoDecimals(indexes?: string[], indicatorId?: string) {
    if (indexes && indexes.indexOf(this.mainIndex) === -1) {
      return
    }

    let precision = marketDecimals[this.mainIndex]
    const price = this.getPrice()

    // price axis: whole numbers from 1000 (BTC, ETH...), 2 decimals from 1,
    // the market's own decimals below 1
    if (price >= 1000) {
      precision = 0
    } else if (price >= 1) {
      precision = 2
    }

    for (let i = 0; i < this.loadedIndicators.length; i++) {
      if (indicatorId && indicatorId !== this.loadedIndicators[i].id) {
        continue
      }

      let priceFormat = this.loadedIndicators[i].options.priceFormat || {
        type: 'price'
      }

      const indicatorPrecision =
        typeof precision === 'number'
          ? precision
          : typeof priceFormat.precision === 'number'
            ? priceFormat.precision
            : 2

      if (
        !priceFormat.auto ||
        priceFormat.type === 'volume' ||
        priceFormat.precision === indicatorPrecision
      ) {
        continue
      }

      const precisionOptions = {
        precision: indicatorPrecision,
        minMove: 1 / Math.pow(10, indicatorPrecision)
      }

      priceFormat = {
        ...priceFormat,
        ...precisionOptions,
        auto: true
      }

      store.dispatch(this.paneId + '/setIndicatorOption', {
        id: this.loadedIndicators[i].id,
        key: 'priceFormat',
        value: priceFormat,
        silent: true
      })

      const priceScale =
        store.state[this.paneId].priceScales[
          this.loadedIndicators[i].options.priceScaleId
        ]

      store.commit(this.paneId + '/SET_PRICE_SCALE', {
        id: this.loadedIndicators[i].options.priceScaleId,
        priceScale: {
          ...priceScale,
          priceFormat: precisionOptions
        }
      })

      for (let j = 0; j < this.loadedIndicators[i].apis.length; j++) {
        this.loadedIndicators[i].apis[j].applyOptions({
          priceFormat: precisionOptions
        })
      }
    }
  }

  getPrice() {
    if (!this.activeRenderer) {
      return null
    }

    if (this.activeRenderer.series.price) {
      if (this.activeRenderer.series.price.close) {
        return this.activeRenderer.series.price.close
      }

      if (this.activeRenderer.series.price.value) {
        return this.activeRenderer.series.price.value
      }
    }

    if (this.activeRenderer.price) {
      return this.activeRenderer.price
    }

    this.activeRenderer.price = +seriesUtils.avg_close
      .update({}, this.activeRenderer)
      .toFixed(8)

    return this.activeRenderer.price
  }

  getChartCanvas(): HTMLCanvasElement {
    return this.chartElement.querySelector(
      'tr:first-child td:nth-child(2) canvas:nth-child(2)'
    )
  }

  restart() {
    this.destroy()
    this.initialize()
  }

  /**
   * the history and the live candles sometimes merge wrong on the first load,
   * a restart always fixes it: done once per chart when the app opens, a few
   * seconds after its bars loaded (live trades flowing by then)
   */
  private scheduleOpeningRestart() {
    if (
      openingRestarted.has(this.paneId) ||
      !openingPanes ||
      !openingPanes.has(this.paneId)
    ) {
      return
    }

    openingRestarted.add(this.paneId)
    clearTimeout(this._openingRestartTimeout)

    this._openingRestartTimeout = window.setTimeout(() => {
      this._openingRestartTimeout = null

      if (this.chartInstance) {
        console.debug(`[chart/${this.paneId}] restart after the first load`)
        this.restart()
      }
    }, OPENING_RESTART_DELAY)
  }

  /**
   * fetch whatever is missing based on visiblerange
   * @param {TimeRange} range range to fetch
   */
  fetch(range?: TimeRange) {
    if (!range) {
      this.hasReachedEnd = false
    }
    const alreadyHasData =
      this.chartCache.cacheRange && this.chartCache.cacheRange.from

    if (!range && !alreadyHasData) {
      this.setFilling(true)
    }

    if (!this.historicalMarkets.length) {
      this.setFilling(false)
      return
    }

    const timeframe = +(store.state[this.paneId] as ChartPaneState).timeframe

    if (!timeframe) {
      this.hasReachedEnd = true
      this.setFilling(false)
      return
    }

    // history from Binance candles: timeframes made of whole candles only
    if (
      !historicalService.supportsTimeframe(timeframe, this.historicalMarkets)
    ) {
      this.setFilling(false)
      return
    }

    const visibleRange = this.getVisibleRange() as TimeRange

    let rangeToFetch

    if (!range) {
      let rightTime

      if (alreadyHasData) {
        rightTime = this.chartCache.cacheRange.from
      } else if (visibleRange && visibleRange.from) {
        rightTime =
          visibleRange.from + store.state.settings.timezoneOffset / 1000
      } else {
        rightTime = Date.now() / 1000
      }

      rangeToFetch = {
        from: rightTime - timeframe * 20,
        to: rightTime
      }
    } else {
      rangeToFetch = range
    }

    rangeToFetch.from = floorTimestampToTimeframe(
      Math.round(rangeToFetch.from),
      timeframe
    )
    rangeToFetch.to =
      floorTimestampToTimeframe(Math.round(rangeToFetch.to), timeframe) +
      timeframe

    if (this.chartCache.cacheRange.from) {
      rangeToFetch.to = Math.min(
        floorTimestampToTimeframe(this.chartCache.cacheRange.from, timeframe),
        rangeToFetch.to
      )
    }

    const barsCount = Math.floor(
      (rangeToFetch.to - rangeToFetch.from) / timeframe
    )
    const bytesPerBar = 112
    const estimatedSize = formatBytes(
      barsCount * this.historicalMarkets.length * bytesPerBar
    )

    store.dispatch('app/showNotice', {
      id: 'fetching-' + this.paneId,
      timeout: 15000,
      title: `Fetching ${
        barsCount * this.historicalMarkets.length
      } bars (~${estimatedSize})`,
      type: 'info'
    })

    this.isLoading = true

    return Promise.all([
      historicalService.fetch(
        rangeToFetch.from * 1000,
        rangeToFetch.to * 1000,
        timeframe,
        this.historicalMarkets
      ),
      // past liquidations (not in the candles): every market of the chart
      liquidationsService
        .getBars(
          this.getMarketsCoins(),
          rangeToFetch.from,
          rangeToFetch.to,
          timeframe,
          this.isOddTimeframe
        )
        .catch(() => [] as Bar[])
    ])
      .then(([results, liquidations]) => {
        this.onHistorical(
          addLiquidationBars(results, liquidations),
          !range && !alreadyHasData
        )

        if (!range && !alreadyHasData) {
          this.scheduleOpeningRestart()
        }
      })
      .catch(err => {
        console.error(err)

        this.hasReachedEnd = true
      })
      .then(() => {
        // already hiding when fetches follow each other: nothing to do
        store
          .dispatch('app/hideNotice', 'fetching-' + this.paneId)
          .catch(() => undefined)

        setTimeout(() => {
          this.isLoading = false

          this.fetchMore(
            this.chartInstance.timeScale().getVisibleLogicalRange()
          )
        }, 200)
      })
  }

  /**
   * Handle the historical service response
   * Split bars into chunks and add to chartCache
   * Render chart once everything is done
   */
  onHistorical(response: HistoricalResponse, latest?: boolean) {
    const bars = latest ? this.takeOpenCandle(response.data) : response.data
    const to = bars.length
      ? bars[bars.length - 1].time
      : response.from - this.timeframe

    const chunk: Chunk = {
      from: Math.min(response.from, to),
      to,
      bars
    }

    this.chartCache.saveChunk(chunk)

    if (this.isPrepending) {
      registerPrependFromHistorical(this.prepend, response)
    }

    this.renderAll(true)
  }

  /**
   * coin of every market of the chart (past liquidations files)
   */
  getMarketsCoins() {
    const coins: { [market: string]: string } = {}

    for (const market in this.marketsFilters) {
      const product = store.state.panes.marketsListeners[market]

      if (product && product.base) {
        coins[market] = product.base
      }
    }

    return coins
  }

  /**
   * the candle still open (end of the latest history) goes to the live candle
   * instead of the cache: a full redraw (a market's first trade, scrolling
   * back, settings) rebuilt it from the history alone, erasing everything
   * received live since, liquidations included (not in the history)
   * @returns the closed candles
   */
  takeOpenCandle(bars: Bar[]) {
    if (!bars.length) {
      return bars
    }

    const openTime = this.activeRenderer
      ? this.activeRenderer.timestamp
      : bars[bars.length - 1].time
    const index = bars.findIndex(bar => bar.time >= openTime)

    if (index === -1) {
      return bars
    }

    if (!this.activeRenderer) {
      this.activeRenderer = this.createRenderer(openTime)
    }

    for (let i = index; i < bars.length; i++) {
      const bar = bars[i]

      // newer than the live candle: comes live
      if (bar.time !== openTime) {
        continue
      }

      const market = bar.exchange + ':' + bar.pair
      const source = this.activeRenderer.sources[market]

      if (bar.empty) {
        // past liquidations only (no candle of this market in the history)
        if (source) {
          source.lbuy += bar.lbuy
          source.lsell += bar.lsell
        } else {
          this.activeRenderer.sources[market] = {
            ...cloneSourceBar(bar),
            active: this.marketsFilters[market],
            empty: true
          }
        }
      } else if (!source || source.empty) {
        this.activeRenderer.sources[market] = {
          ...cloneSourceBar(bar),
          lbuy: (source ? source.lbuy : 0) + bar.lbuy,
          lsell: (source ? source.lsell : 0) + bar.lsell,
          active: this.marketsFilters[market],
          empty: false
        }
      } else {
        // trades received live since the page opened, mostly in the history
        source.open = bar.open
        source.high = Math.max(source.high, bar.high)
        source.low = Math.min(source.low, bar.low)
        source.vbuy = Math.max(source.vbuy, bar.vbuy)
        source.vsell = Math.max(source.vsell, bar.vsell)
        source.cbuy = Math.max(source.cbuy, bar.cbuy)
        source.csell = Math.max(source.csell, bar.csell)
        // past liquidations (live ones are in the source already)
        source.lbuy += bar.lbuy
        source.lsell += bar.lsell
      }

      this.activeRenderer.bar.empty = false
    }

    return bars.slice(0, index)
  }

  async fetchMore(visibleLogicalRange) {
    if (this.isLoading) {
      return
    }

    // the visible range is covered by bars (or no more history): loader off
    if ((await this.fetchMoreBars(visibleLogicalRange)) === 'filled') {
      this.setFilling(false)
    }
  }

  /**
   * older bars when the visible range goes past the loaded ones
   * @returns 'filled' when the visible range needs no more bars,
   * 'skipped' when this range was already asked for, 'fetched' otherwise
   */
  private async fetchMoreBars(
    visibleLogicalRange
  ): Promise<'filled' | 'skipped' | 'fetched'> {
    if (this.hasReachedEnd || !visibleLogicalRange) {
      return 'filled'
    }

    const logicalRangeId = `${visibleLogicalRange.from},${visibleLogicalRange.to}`

    if (
      visibleLogicalRange.from > 0 &&
      this.activeRenderer.length > this.activeRenderer.minLength
    ) {
      return 'filled'
    }

    if (
      this.previousLogicalRange &&
      this.previousLogicalRange === logicalRangeId
    ) {
      return 'skipped'
    }

    this.previousLogicalRange = logicalRangeId

    let indicatorLength = 0

    if (this.activeRenderer) {
      for (const indicatorId in this.activeRenderer.indicators) {
        if (!this.activeRenderer.indicators[indicatorId].minLength) {
          continue
        }
        indicatorLength = Math.max(
          indicatorLength,
          this.activeRenderer.indicators[indicatorId].minLength
        )
      }
    }

    const barsToLoad =
      Math.round(
        Math.min(Math.abs(visibleLogicalRange.from) + indicatorLength, 500)
      ) + 1

    if (!barsToLoad) {
      return 'filled'
    }

    const rangeToFetch = {
      from:
        this.chartCache.cacheRange.from -
        barsToLoad * store.state[this.paneId].timeframe,
      to: this.chartCache.cacheRange.from - 1
    }

    await this.fetch(rangeToFetch)

    return 'fetched'
  }

  /**
   * zoom = candle width relative to DEFAULT_BAR_SPACING (1x)
   * @param zoom ex: 2 for candles twice as wide as default
   * @param scrollToLatest bring the latest candle back to the right edge
   */
  setZoom(zoom: number, scrollToLatest = false) {
    if (!this.chartInstance || !(zoom > 0)) {
      return
    }

    const barSpacing =
      Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom)) * DEFAULT_BAR_SPACING
    const timeScale = this.chartInstance.timeScale()

    if (scrollToLatest) {
      timeScale.applyOptions({
        barSpacing,
        rightOffset: Math.ceil(
          (this.chartElement.clientWidth * 0.1) / barSpacing
        )
      })
      timeScale.scrollToRealTime()
    } else {
      timeScale.applyOptions({ barSpacing })
    }

    store.commit(this.paneId + '/SET_BAR_SPACING', barSpacing)
  }

  getBarSpacing(visibleLogicalRange) {
    if (!visibleLogicalRange) {
      return defaultChartOptions.timeScale.barSpacing
    }

    // visible range = width / barSpacing - 1 bars (see lightweight-charts'
    // TimeScale._updateVisibleRange)
    return (
      this.chartInstance.timeScale().width() /
      (visibleLogicalRange.to - visibleLogicalRange.from + 1)
    )
  }

  trimChart() {
    if (Date.now() > this._timeToRecycle) {
      const visibleRange = this.getVisibleRange() as TimeRange

      let end

      if (visibleRange) {
        const visibleLogicalRange = this.chartInstance
          .timeScale()
          .getVisibleLogicalRange() as TimeRange

        if (visibleLogicalRange) {
          const count = visibleLogicalRange.to - visibleLogicalRange.from
          if (visibleLogicalRange.from < 0 || count > MAX_BARS_PER_CHUNKS) {
            if (
              this.activeRenderer &&
              this.renderedRange.from &&
              this.activeRenderer.type === 'time' &&
              this.activeRenderer.minLength
            ) {
              end = Math.max(
                visibleRange.from - (visibleRange.to - visibleRange.from) * 2,
                this.renderedRange.to -
                  this.activeRenderer.timeframe * this.activeRenderer.minLength
              )
            } else {
              end =
                visibleRange.from - (visibleRange.to - visibleRange.from) * 2
            }
          }
        }
      }

      if (this.chartCache.trim(end)) {
        this.renderAll()
      }

      this.setTimeToRecycle()
    }

    this._recycleTimeout = setTimeout(
      this.trimChart.bind(this),
      1000 * 60 * 15
    ) as unknown as number
  }

  setupRecycle() {
    this._recycleTimeout = setTimeout(
      this.trimChart.bind(this),
      1000 * 60 * 3
    ) as unknown as number
    this.setTimeToRecycle()
  }

  clearRecycle() {
    clearTimeout(this._recycleTimeout)
  }

  setTimeToRecycle() {
    const now = Date.now()

    if (this.type === 'time') {
      const chartCanvas = this.getChartCanvas()
      const chartWidth = chartCanvas.clientWidth
      const barSpacing = this.getBarSpacing(
        this.chartInstance.timeScale().getVisibleLogicalRange()
      )
      this._timeToRecycle =
        now +
        Math.min(
          1000 * 60 * 60 * 24,
          (this.timeframe * 1000 * (chartWidth / barSpacing)) / 2
        )
    }

    this._timeToRecycle = now + 900000
  }

  async refreshChartDimensions() {
    if (!this.chartInstance) {
      return
    }

    let headerHeight = 0

    // the footer ("Move header to bottom") lays over the chart
    if (!isHeaderAtBottom()) {
      const zoom = store.state.panes.panes[this.paneId].zoom || 1
      headerHeight = getHeaderEm() * zoom * 16
    }

    const paneElement = this.chartElement.parentElement
    const width = paneElement.clientWidth
    const height = paneElement.clientHeight - headerHeight

    // hidden (another chart is maximized): keeps its size
    if (width <= 0 || height <= 0) {
      return
    }

    this.chartInstance.resize(width, height)

    // the header's share of the chart changed (header moved, resize)
    this.refreshAllPriceScales()
    this.placePriceWatermark(true)
  }

  async saveIndicatorPreview(indicatorId) {
    const chartOptions = merge(
      getChartOptions(defaultChartOptions, this.paneId),
      getChartBarSpacingOptions(this.paneId, 840),
      {
        timeScale: {
          visible: false,
          barSpacing: 4,
          rightOffset: Math.ceil((840 * 0.1) / 4)
        },
        rightPriceScale: {
          visible: false
        },
        leftPriceScale: {
          visible: false
        }
      }
    )

    const chartElement = document.createElement('div')
    chartElement.style.width = `${840}px`
    chartElement.style.height = `${420}px`
    chartElement.style.position = 'fixed'
    chartElement.style.visibility = 'hidden'
    document.body.appendChild(chartElement)

    const chartInstance = createTVChart(chartElement, chartOptions) as IChartApi

    const apis = {}
    for (const loadedIndicator of this.loadedIndicators) {
      for (let i = 0; i < loadedIndicator.apis.length; i++) {
        const api = loadedIndicator.apis[i]
        const { id } = api

        apis[id] = {
          original: api
        }

        const serieType = api.seriesType()
        const options = getSerieOptions(
          loadedIndicator,
          loadedIndicator.model.plots[i]
        )

        apis[id].copy = chartInstance[`add${serieType}Series`](options)
        apis[id].copy.id = id
        apis[id].visible = loadedIndicator.id === indicatorId
        loadedIndicator.apis[i] = apis[id].copy
      }
    }

    const { computedSeries } = this.computeBars(
      this.chartCache.chunks.length
        ? this.chartCache.chunks.reduce(
            (bars, chunk) => bars.concat(chunk.bars),
            []
          )
        : []
    )

    for (const loadedIndicator of this.loadedIndicators) {
      for (let i = 0; i < loadedIndicator.apis.length; i++) {
        const { id } = loadedIndicator.apis[i]
        loadedIndicator.apis[i] = apis[id].original
      }
    }

    for (const apiId in computedSeries) {
      apis[apiId].copy.setData(computedSeries[apiId])
    }

    await sleep(1)

    for (const apiId in apis) {
      if (!apis[apiId].visible) {
        apis[apiId].copy.applyOptions({
          visible: false
        })
      }
    }

    const chartCanvas = chartInstance.takeScreenshot()
    const blob = await new Promise<Blob>(resolve =>
      chartCanvas.toBlob(blob => resolve(blob))
    )
    const { libraryId } = store.state[this.paneId].indicators[indicatorId]
    workspacesService.saveIndicatorPreview(libraryId, blob)

    for (const apiId in apis) {
      chartInstance.removeSeries(apis[apiId].copy)
    }
    chartInstance.remove()

    document.body.removeChild(chartElement)
  }

  toggleTimeframeDropdown(event) {
    return this.chartControl.toggleTimeframeDropdown(event)
  }

  getAxisSize() {
    // charts always have the right price scale and the time scale (no left scale)
    const axis = {
      top: 0,
      left: 0,
      right: this.chartElement.querySelector(
        'tr:first-child td:last-child canvas'
      ).clientWidth,
      time: this.chartElement.querySelector(
        'tr:last-child td:nth-child(2) canvas'
      ).clientHeight
    }

    this.axis = axis

    return this.axis
  }
}
