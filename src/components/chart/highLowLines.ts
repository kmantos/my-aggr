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
import {
  drawAxisLabel,
  formatLabelPrice,
  getAxisLabelGeometry,
  getLabelsArea,
  PriceLabelBox
} from './priceLabel'
import type Chart from './chart'

// the candles on screen are scanned again at least this often (live candle,
// loaded history), and right away when scrolling or zooming
const REFRESH_INTERVAL = 250

// dark text on the light alerts gray
const LABEL_TEXT_COLOR = 'black'

type Side = 'high' | 'low'

const SIDES: Side[] = ['high', 'low']

/**
 * Dashed lines at the highest and lowest price of the candles on screen, with
 * both prices on the price scale (like TradingView's high and low lines),
 * same gray as the alerts lines.
 * They follow scrolling, zooming and the live candle.
 * The prices are drawn here like the live price (2 decimals, text fitting
 * the price scale), always fully visible and clear of the live price, the
 * lines by the chart.
 * Settings > Data turns them on or off for every chart.
 */
export default class HighLowLines {
  private frame: number
  private api: ISeriesApi<SeriesType>
  private extremes: { [side in Side]: number }
  private lines: { [side in Side]: IPriceLine }
  private labels: { [side in Side]: HTMLDivElement }
  private rendered: { [side in Side]: string }
  private rangeKey: string
  private scannedAt = 0

  constructor(private chart: Chart) {}

  attach() {
    this.detach()

    this.labels = { high: null, low: null }
    this.rendered = { high: null, low: null }

    for (const side of SIDES) {
      const label = document.createElement('div')
      label.className = 'chart-price-label -high-low'
      label.style.display = 'none'
      this.chart.chartElement.appendChild(label)
      this.labels[side] = label
    }

    this.loop()
  }

  detach() {
    if (this.frame) {
      cancelAnimationFrame(this.frame)
      this.frame = null
    }

    this.remove()
    this.api = null

    if (this.labels) {
      for (const side of SIDES) {
        this.labels[side].remove()
      }

      this.labels = null
    }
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
    this.renderLabels()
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

    if (
      this.lines &&
      rangeKey === this.rangeKey &&
      now - this.scannedAt < REFRESH_INTERVAL
    ) {
      return
    }

    this.rangeKey = rangeKey
    this.scannedAt = now

    const extremes = this.getExtremes(range)

    if (!extremes) {
      this.remove()
      return
    }

    this.extremes = extremes

    if (!this.lines) {
      this.lines = {
        high: this.createLine(extremes.high),
        low: this.createLine(extremes.low)
      }
      return
    }

    for (const side of SIDES) {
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
      // drawn here (more decimals than the price scale)
      axisLabelVisible: false,
      title: ''
    })
  }

  /**
   * every frame: the labels follow the price scale (zoom, autoscale)
   */
  private renderLabels() {
    if (!this.labels) {
      return
    }

    const boxes = {
      high: this.getLabelBox('high'),
      low: this.getLabelBox('low')
    }

    if (boxes.high && boxes.low) {
      const highFirst = boxes.high.coordinate <= boxes.low.coordinate

      this.separateLabels(
        highFirst ? boxes.high : boxes.low,
        highFirst ? boxes.low : boxes.high
      )
    }

    this.avoidLivePrice(boxes)

    for (const side of SIDES) {
      const box = boxes[side]
      const key = box ? JSON.stringify(box) : ''

      if (key !== this.rendered[side]) {
        this.rendered[side] = key
        drawAxisLabel(this.labels[side], box)
      }
    }
  }

  private getLabelBox(side: Side): PriceLabelBox {
    if (!this.lines || !this.extremes) {
      return null
    }

    const price = this.extremes[side]
    const coordinate = this.api.priceToCoordinate(price)

    // charts only have the right price scale (plus the time scale)
    if (
      coordinate === null ||
      (this.api.options() as any).priceScaleId !== 'right'
    ) {
      return null
    }

    const text = formatLabelPrice(this.api, price)
    // always fully visible, at the edge of the chart when off screen
    const geometry = getAxisLabelGeometry(this.chart, coordinate, [text], true)

    if (!geometry) {
      return null
    }

    return {
      ...geometry,
      text,
      background: ALERT_LINE_COLOR,
      color: LABEL_TEXT_COLOR
    }
  }

  /**
   * both labels at the same edge (prices off screen) or close prices: one
   * under the other, in the order of their lines, away from the nearest edge
   * @param upper label of the upper line
   * @param lower label of the lower line
   */
  private separateLabels(upper: PriceLabelBox, lower: PriceLabelBox) {
    if (upper.top + upper.height <= lower.top) {
      return
    }

    if (upper.top < this.chart.chartElement.clientHeight / 2) {
      lower.top = upper.top + upper.height
    } else {
      upper.top = lower.top - upper.height
    }
  }

  /**
   * the live price label stays at the price: a label it would cover goes
   * next to it, on the side of its line (the other side when there is no
   * room)
   */
  private avoidLivePrice(boxes: { [side in Side]: PriceLabelBox }) {
    const live = this.chart.priceLabel && this.chart.priceLabel.box

    if (!live) {
      return
    }

    const area = getLabelsArea(this.chart)

    for (const side of SIDES) {
      const box = boxes[side]

      if (
        !box ||
        box.top + box.height <= live.top ||
        box.top >= live.top + live.height
      ) {
        continue
      }

      const other = boxes[side === 'high' ? 'low' : 'high']
      // upper line of the two (the high one unless the chart is flipped)
      const upper = other
        ? box.coordinate < other.coordinate ||
          (box.coordinate === other.coordinate && side === 'high')
        : side === 'high'
      // line at the live price: the upper line goes above
      const above =
        box.coordinate < live.coordinate ||
        (box.coordinate === live.coordinate && upper)
      const aboveTop = live.top - box.height
      const belowTop = live.top + live.height
      const fitsAbove = aboveTop >= area.top
      const fitsBelow = belowTop + box.height <= area.bottom

      box.top =
        (above && (fitsAbove || !fitsBelow)) ||
        (!above && !fitsBelow && fitsAbove)
          ? aboveTop
          : belowTop
    }
  }

  private remove() {
    if (this.lines && this.api) {
      this.api.removePriceLine(this.lines.high)
      this.api.removePriceLine(this.lines.low)
    }

    this.lines = null
    this.extremes = null
    this.rangeKey = null
  }
}
