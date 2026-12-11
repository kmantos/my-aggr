import {
  IPriceLine,
  ISeriesApi,
  LogicalRange,
  SeriesType
} from 'lightweight-charts'
import store from '@/store'
import { ALERT_LINE_COLOR, ALERT_LINE_WIDTH } from '@/utils/constants'
import {
  drawAxisLabel,
  formatLabelPrice,
  getAxisLabelGeometry,
  getLabelsArea,
  PriceLabelBox
} from './priceLabel'
import { animateDustLayer, DUST_LAYERS, DUST_TOTAL } from '@/utils/dust'
import type Chart from './chart'

// the candles on screen are scanned again at least this often (live candle,
// loaded history), and right away when scrolling or zooming
const REFRESH_INTERVAL = 250

// dark text on the light alerts gray
const LABEL_TEXT_COLOR = 'black'

type Side = 'high' | 'low'

const SIDES: Side[] = ['high', 'low']

// new high / low printed by the last candle: the old label turns to dust
// (like the stream's pills) while the new one fades in
const NEW_LABEL_FADE = 300
// at most once in this time per label (a fast pump prints a high every tick)
const DUST_INTERVAL = 2000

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
  private extremes: {
    high: number
    low: number
    printed: { [side in Side]: boolean }
  }
  private lines: { [side in Side]: IPriceLine }
  private labels: { [side in Side]: HTMLDivElement }
  private rendered: { [side in Side]: string }
  // high / low labels as last drawn (indicator labels stay clear of them)
  placed: PriceLabelBox[] = []
  private rangeKey: string
  private scannedAt = 0
  private dustedAt: { [side in Side]?: number } = {}
  private dusts: HTMLElement[] = []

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

    for (const dust of this.dusts) {
      dust.remove()
    }

    this.dusts = []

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

  // the labels are drawn with the live price label (renderLabels)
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
      const previous = this.lines[side].options().price

      if (previous !== extremes[side]) {
        if (
          extremes.printed[side] &&
          (side === 'high'
            ? extremes[side] > previous
            : extremes[side] < previous)
        ) {
          this.turnToDust(side, now)
        }

        this.lines[side].applyOptions({ price: extremes[side] })
      }
    }
  }

  /**
   * old label to dust: copies of it, each with a share of the dust, blow
   * away (the label itself moves to the new price and fades in)
   */
  private turnToDust(side: Side, now: number) {
    const label = this.labels && this.labels[side]

    if (
      !label ||
      label.style.display === 'none' ||
      typeof label.animate !== 'function' ||
      now - (this.dustedAt[side] || 0) < DUST_INTERVAL ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return
    }

    this.dustedAt[side] = now

    const layers: HTMLElement[] = []

    for (let i = 0; i < DUST_LAYERS; i++) {
      const layer = label.cloneNode(true) as HTMLElement
      layer.classList.add('-dust')
      label.parentElement.insertBefore(layer, label)
      animateDustLayer(layer, i)
      layers.push(layer)
    }

    this.dusts.push(...layers)

    label.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: NEW_LABEL_FADE,
      easing: 'ease-out'
    })

    setTimeout(() => {
      for (const layer of layers) {
        layer.remove()
      }

      this.dusts = this.dusts.filter(layer => !layers.includes(layer))
    }, DUST_TOTAL)
  }

  /**
   * highest high and lowest low of the candles on screen (value for a line
   * series)
   */
  private getExtremes(range: LogicalRange) {
    let high = -Infinity
    let low = Infinity
    let highIndex = -1
    let lowIndex = -1
    let lastIndex = -1

    for (let i = Math.max(0, Math.ceil(range.from)); i <= range.to; i++) {
      const bar = this.api.dataByIndex(i) as any

      if (!bar) {
        continue
      }

      lastIndex = i

      const barHigh = typeof bar.high === 'number' ? bar.high : bar.value
      const barLow = typeof bar.low === 'number' ? bar.low : bar.value

      if (typeof barHigh === 'number' && barHigh > high) {
        high = barHigh
        highIndex = i
      }

      if (typeof barLow === 'number' && barLow < low) {
        low = barLow
        lowIndex = i
      }
    }

    // printed by the live candle (last one of the chart, on screen), not
    // brought on screen by scrolling or zooming
    const live = lastIndex >= 0 && !this.api.dataByIndex(lastIndex + 1)

    return high >= low
      ? {
          high,
          low,
          printed: {
            high: live && highIndex === lastIndex,
            low: live && lowIndex === lastIndex
          }
        }
      : null
  }

  private createLine(price: number) {
    return this.api.createPriceLine({
      price,
      color: ALERT_LINE_COLOR,
      lineWidth: ALERT_LINE_WIDTH,
      // short dashes: alert lines have long ones
      lineStyle: 2,
      // drawn here (more decimals than the price scale)
      axisLabelVisible: false,
      title: ''
    })
  }

  /**
   * every frame (called by the live price label, priceLabel.ts): draws the
   * high and low labels, following the price scale (zoom, autoscale), and
   * places the live price label with them
   * @param live live price label (null when hidden)
   * @returns the live price label, moved if needed
   */
  renderLabels(live: PriceLabelBox): PriceLabelBox {
    if (!this.labels) {
      this.placed = []
      return live
    }

    const boxes = {
      high: this.getLabelBox('high'),
      low: this.getLabelBox('low')
    }

    this.placeLabels([boxes.high, live, boxes.low].filter(Boolean))
    this.placed = [boxes.high, boxes.low].filter(Boolean)

    for (const side of SIDES) {
      const box = boxes[side]
      const key = box ? JSON.stringify(box) : ''

      if (key !== this.rendered[side]) {
        this.rendered[side] = key
        drawAxisLabel(this.labels[side], box)
      }
    }

    return live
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
   * labels in the order of their prices on screen (same price: high, live
   * price, low), one next to the other when they would cover each other,
   * inside the chart (out of its header and time axis)
   * @param labels high, live price and low labels (when shown), in this order
   */
  private placeLabels(labels: PriceLabelBox[]) {
    if (!labels.length) {
      return
    }

    // stable: same price keeps the high, live price, low order
    labels.sort((a, b) => a.coordinate - b.coordinate)

    const area = getLabelsArea(this.chart)
    const last = labels[labels.length - 1]

    this.stackDown(labels)

    // back inside from the bottom edge
    last.top = Math.min(last.top, area.bottom - last.height)

    for (let i = labels.length - 2; i >= 0; i--) {
      labels[i].top = Math.min(
        labels[i].top,
        labels[i + 1].top - labels[i].height
      )
    }

    // then from the top edge (chart too small for all: the last ones overlap)
    if (labels[0].top < area.top) {
      labels[0].top = area.top
      this.stackDown(labels)
    }
  }

  private stackDown(labels: PriceLabelBox[]) {
    for (let i = 1; i < labels.length; i++) {
      labels[i].top = Math.max(
        labels[i].top,
        labels[i - 1].top + labels[i - 1].height
      )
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
