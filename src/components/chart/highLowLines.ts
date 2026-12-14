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
import type Chart from './chart'

// the candles on screen are scanned again at least this often (live candle,
// loaded history), and right away when scrolling or zooming
const REFRESH_INTERVAL = 250

// dark text on the light alerts gray
const LABEL_TEXT_COLOR = 'black'

type Side = 'high' | 'low'

const SIDES: Side[] = ['high', 'low']

// the high or low changed (new high / low, scrolling, zooming): the old
// label's background crumbles to dust from right to left while its price
// slides to the new place, where the new background fades in
const CRUMBLE_WIPE = 700
const CRUMBLE_DUST_LIFE = 1200
const CRUMBLE_FADE_DELAY = 150
const CRUMBLE_FADE = 500
const CRUMBLE_DUST = 160
const SLIDE_DURATION = 450

interface Slide {
  el: HTMLDivElement
  from: number
  top: number
  start: number
}

interface Crumble {
  side: Side
  start: number
  ghost: HTMLDivElement
  left: number
  width: number
  dust: { x: number; y: number; vx: number; vy: number; r: number }[]
}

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
  // high / low labels as last drawn (indicator labels stay clear of them)
  placed: PriceLabelBox[] = []
  private rangeKey: string
  private scannedAt = 0
  private crumbles: Crumble[] = []
  private slides: { [side in Side]?: Slide } = {}
  private dustCanvas: HTMLCanvasElement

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
    this.clearCrumbles()

    if (this.dustCanvas) {
      this.dustCanvas.remove()
      this.dustCanvas = null
    }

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
    this.drawCrumbles()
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
        this.crumble(side, now)
        this.lines[side].applyOptions({ price: extremes[side] })
      }
    }
  }

  /**
   * old label to dust: a copy of it is wiped from right to left, dust
   * falling from the wiped edge, while the label itself (at the new price)
   * fades in
   */
  private crumble(side: Side, now: number) {
    const label = this.labels && this.labels[side]

    if (
      !label ||
      label.style.display === 'none' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return
    }

    // background only: the price slides (see slide)
    const ghost = label.cloneNode(true) as HTMLDivElement
    ghost.classList.add('-crumble')
    ghost.style.color = 'transparent'
    label.parentElement.insertBefore(ghost, label)

    const left = label.offsetLeft
    const top = label.offsetTop
    const width = label.offsetWidth
    const height = label.offsetHeight
    const dust = []

    for (let i = 0; i < CRUMBLE_DUST; i++) {
      dust.push({
        x: left + Math.random() * width,
        y: top + Math.random() * height,
        vx: 8 + Math.random() * 30,
        vy: -6 + Math.random() * 18,
        r: 0.6 + Math.random() * 1.1
      })
    }

    this.crumbles.push({ side, start: now, ghost, left, width, dust })
    label.style.opacity = '0'
    // the price is drawn by the slide meanwhile
    label.classList.add('-no-text')
    this.startSlide(side, label, top, now)
  }

  /**
   * the price text leaves the old label and slides to the new one (from
   * where it is when already sliding)
   */
  private startSlide(
    side: Side,
    label: HTMLDivElement,
    top: number,
    now: number
  ) {
    let slide = this.slides[side]

    if (slide) {
      slide.from = slide.top
      slide.start = now
      return
    }

    const el = document.createElement('div')
    el.className = 'chart-price-label -high-low -slide'
    label.parentElement.appendChild(el)
    slide = this.slides[side] = { el, from: top, top, start: now }
  }

  // the price keeps the label's text color (black) all along
  private drawSlide(side: Side, now: number) {
    const slide = this.slides[side]
    const label = this.labels && this.labels[side]

    if (!slide || !label) {
      return
    }

    const progress = easeOutCubic(
      Math.min(1, (now - slide.start) / SLIDE_DURATION)
    )

    slide.top = slide.from + (label.offsetTop - slide.from) * progress
    slide.el.style.cssText = label.style.cssText
    slide.el.style.top = slide.top + 'px'
    slide.el.style.background = 'transparent'
    slide.el.style.opacity = ''

    if (slide.el.textContent !== label.textContent) {
      slide.el.textContent = label.textContent
    }
  }

  private endSlide(side: Side) {
    const slide = this.slides[side]

    if (slide) {
      slide.el.remove()
      delete this.slides[side]
    }
  }

  private drawCrumbles() {
    if (!this.crumbles.length) {
      return
    }

    const canvas = this.getDustCanvas()
    const ctx = canvas.getContext('2d')
    const ratio = window.devicePixelRatio || 1
    const now = performance.now()

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = ALERT_LINE_COLOR

    for (const crumble of this.crumbles) {
      const elapsed = now - crumble.start
      const wipe = easeOutCubic(Math.min(1, elapsed / CRUMBLE_WIPE))

      crumble.ghost.style.clipPath = `inset(0 ${wipe * 100}% 0 0)`

      for (const grain of crumble.dust) {
        // born when the wipe passes it
        const born =
          ((crumble.left + crumble.width - grain.x) / crumble.width) *
          CRUMBLE_WIPE
        const age = (elapsed - born) / 1000

        if (age < 0 || age * 1000 > CRUMBLE_DUST_LIFE) {
          continue
        }

        ctx.globalAlpha = 1 - (age * 1000) / CRUMBLE_DUST_LIFE
        ctx.beginPath()
        ctx.arc(
          grain.x + grain.vx * age,
          grain.y + grain.vy * age + 60 * age * age,
          grain.r,
          0,
          Math.PI * 2
        )
        ctx.fill()
      }
    }

    ctx.globalAlpha = 1

    // the labels fade in after their latest crumble
    for (const side of SIDES) {
      const latest = this.crumbles
        .filter(crumble => crumble.side === side)
        .pop()

      if (latest && this.labels) {
        const background = Math.max(
          0,
          Math.min(1, (now - latest.start - CRUMBLE_FADE_DELAY) / CRUMBLE_FADE)
        )

        this.labels[side].style.opacity = background.toString()
        this.drawSlide(side, now)
      }
    }

    for (const crumble of this.crumbles.slice()) {
      if (now - crumble.start > CRUMBLE_WIPE + CRUMBLE_DUST_LIFE) {
        this.endCrumble(crumble)
      }
    }

    if (!this.crumbles.length) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
  }

  private getDustCanvas() {
    const element = this.chart.chartElement
    const ratio = window.devicePixelRatio || 1
    const width = Math.round(element.clientWidth * ratio)
    const height = Math.round(element.clientHeight * ratio)

    if (!this.dustCanvas) {
      this.dustCanvas = document.createElement('canvas')
      this.dustCanvas.className = 'chart-high-low-dust'
      element.appendChild(this.dustCanvas)
    }

    if (this.dustCanvas.width !== width || this.dustCanvas.height !== height) {
      this.dustCanvas.width = width
      this.dustCanvas.height = height
    }

    return this.dustCanvas
  }

  private endCrumble(crumble: Crumble) {
    crumble.ghost.remove()
    this.crumbles = this.crumbles.filter(other => other !== crumble)

    if (
      this.labels &&
      !this.crumbles.some(other => other.side === crumble.side)
    ) {
      this.labels[crumble.side].style.opacity = ''
      this.labels[crumble.side].classList.remove('-no-text')
      this.endSlide(crumble.side)
    }
  }

  private clearCrumbles() {
    for (const crumble of this.crumbles.slice()) {
      this.endCrumble(crumble)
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
   * @param alerts alert and hit alert labels (alertLabels.ts, alertHits.ts),
   * moved here if needed
   * @returns the live price label, moved if needed
   */
  renderLabels(live: PriceLabelBox, alerts: PriceLabelBox[] = []) {
    if (!this.labels) {
      // high / low lines off: the live price and the alerts still stacked
      this.placeLabels([live, ...alerts].filter(Boolean))
      this.placed = alerts
      return live
    }

    const boxes = {
      high: this.getLabelBox('high'),
      low: this.getLabelBox('low')
    }

    this.placeLabels([boxes.high, live, boxes.low, ...alerts].filter(Boolean))
    this.placed = [boxes.high, boxes.low, ...alerts].filter(Boolean)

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
   * @param labels high, live price, low and alert labels (when shown), in
   * this order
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

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - t, 3)
}
