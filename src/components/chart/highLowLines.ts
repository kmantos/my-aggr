import {
  IPriceLine,
  ISeriesApi,
  LogicalRange,
  SeriesType
} from 'lightweight-charts'
import store from '@/store'
import {
  ALERT_LINE_COLOR,
  ALERT_LINE_STYLE,
  ALERT_LINE_WIDTH
} from '@/utils/constants'
import type Chart from './chart'

// the candles on screen are scanned again at least this often (live candle,
// loaded history), and right away when scrolling or zooming
const REFRESH_INTERVAL = 250

/**
 * Dashed lines at the highest and lowest price of the candles on screen, with
 * both prices on the price scale (like TradingView's high and low lines),
 * same gray as the alerts lines.
 * They follow scrolling, zooming and the live candle.
 * Settings > Data turns them on or off for every chart.
 */
export default class HighLowLines {
  private frame: number
  private api: ISeriesApi<SeriesType>
  private lines: { high: IPriceLine; low: IPriceLine }
  private rangeKey: string
  private scannedAt = 0

  constructor(private chart: Chart) {}

  attach() {
    this.detach()
    this.loop()
  }

  detach() {
    if (this.frame) {
      cancelAnimationFrame(this.frame)
      this.frame = null
    }

    this.remove()
    this.api = null
  }

  /**
   * the chart removed the price lines of the price series (redraw): the lines
   * are made again on the next frame
   */
  forget() {
    this.lines = null
    this.rangeKey = null
  }

  private loop = () => {
    this.update()
    this.frame = requestAnimationFrame(this.loop)
  }

  private update() {
    const chartInstance = this.chart.chartInstance
    const api =
      chartInstance && store.state.settings.showHighLow !== false
        ? this.chart.getPriceApi()
        : null
    const range = api && chartInstance.timeScale().getVisibleLogicalRange()

    if (api !== this.api) {
      this.remove()
      this.api = api
    }

    if (!range) {
      this.remove()
      return
    }

    const rangeKey = Math.ceil(range.from) + ',' + Math.floor(range.to)
    const now = performance.now()

    if (rangeKey === this.rangeKey && now - this.scannedAt < REFRESH_INTERVAL) {
      return
    }

    this.rangeKey = rangeKey
    this.scannedAt = now

    const extremes = this.getExtremes(range)

    if (!extremes) {
      this.remove()
      return
    }

    if (!this.lines) {
      this.lines = {
        high: this.createLine(extremes.high),
        low: this.createLine(extremes.low)
      }
      return
    }

    for (const side of ['high', 'low']) {
      if (this.lines[side].options().price !== extremes[side]) {
        this.lines[side].applyOptions({ price: extremes[side] })
      }
    }
  }

  /**
   * highest high and lowest low of the candles on screen (value for a line
   * series)
   */
  private getExtremes(range: LogicalRange) {
    let high = -Infinity
    let low = Infinity

    for (let i = Math.max(0, Math.ceil(range.from)); i <= range.to; i++) {
      const bar = this.api.dataByIndex(i) as any

      if (!bar) {
        continue
      }

      const barHigh = typeof bar.high === 'number' ? bar.high : bar.value
      const barLow = typeof bar.low === 'number' ? bar.low : bar.value

      if (typeof barHigh === 'number' && barHigh > high) {
        high = barHigh
      }

      if (typeof barLow === 'number' && barLow < low) {
        low = barLow
      }
    }

    return high >= low ? { high, low } : null
  }

  private createLine(price: number) {
    return this.api.createPriceLine({
      price,
      color: ALERT_LINE_COLOR,
      lineWidth: ALERT_LINE_WIDTH,
      lineStyle: ALERT_LINE_STYLE,
      axisLabelVisible: true,
      title: ''
    })
  }

  private remove() {
    if (this.lines && this.api) {
      this.api.removePriceLine(this.lines.high)
      this.api.removePriceLine(this.lines.low)
    }

    this.lines = null
    this.rangeKey = null
  }
}
