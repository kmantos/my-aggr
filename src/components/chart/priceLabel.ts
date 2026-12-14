import {
  IChartApi,
  ISeriesApi,
  MismatchDirection,
  SeriesType
} from 'lightweight-charts'
import store from '@/store'
import { ChartPaneState } from '@/store/panesSettings/chart'
import { floorTimestampToTimeframe } from '@/utils/helpers'
import { joinRgba, splitColorCode } from '@/utils/colors'
import { formatAmount } from '@/services/productsService'
import type Chart from './chart'

const DAY = 60 * 60 * 24

// lightweight-charts price axis label geometry (see PriceAxisViewRenderer):
// height = fontSize + 2.5px top/bottom padding per 12px of font
// width = inner/outer padding (5px per 12px of font) + text + tick
// (the 1px border is drawn by the scale itself, the label starts after it)
const LABEL_PADDING_RATIO = 2.5 / 12
const LABEL_HORIZONTAL_PADDING_RATIO = 5 / 12
const LABEL_TICK_LENGTH = 5

// labels drawn here: bigger text than the price scale (readable from afar),
// the price scale gets wider for them
const LABEL_FONT_SCALE = 1.15

// volume's green and red (50% over the page): volume, liquidations and live
// price labels (soft white text), the live price's dotted line
const VOLUME_UP_COLOR = 'rgba(59,202,109,0.5)'
const VOLUME_DOWN_COLOR = 'rgba(235,30,47,0.5)'

// the live price label glides to a new price instead of jumping (ms)
const GLIDE_DURATION = 600

// widest label of each chart so far (px): its price scale is kept that wide
const labelsWidths = new WeakMap<IChartApi, number>()

export interface PriceLabelBox {
  text: string
  top: number
  left: number
  width: number
  // all rows
  height: number
  // y of the price (the first row is centered on it, unless moved)
  coordinate: number
  fontSize: number
  fontFamily: string
  background: string
  color: string
  // live price label: glides to its new place when this changes
  price?: number
  // css border-radius (labels of one scale stacked as one block)
  radius?: string
  // whole pixels per row (rows of a block: same height, no gap between them)
  rowHeight?: number
}

let measureContext: CanvasRenderingContext2D

/**
 * price of a label drawn here: 2 decimals (the axis keeps its own rounding),
 * more for prices below 1
 */
export function formatLabelPrice(api: ISeriesApi<SeriesType>, price: number) {
  return price >= 1 ? price.toFixed(2) : api.priceFormatter().format(price)
}

/**
 * position and size of a label on the right price axis, one row per text, the
 * first row centered on the coordinate (null when off screen). Bigger text
 * than the axis: the axis gets wider to fit it
 * @param pinned always fully visible: kept in the candles area (out of the
 * pane header and the time axis), at its edge when the price is off screen
 */
export function getAxisLabelGeometry(
  chart: Chart,
  coordinate: number,
  texts: string[],
  pinned = false
) {
  const chartInstance = chart.chartInstance
  const layout = chartInstance.options().layout
  const scaleWidth = chartInstance.priceScale('right').width()
  const fontSize = Math.round(layout.fontSize * LABEL_FONT_SCALE * 2) / 2
  const rowHeight = fontSize * (1 + LABEL_PADDING_RATIO * 2)
  const rows = texts.filter(Boolean)
  const height = rowHeight * rows.length
  let top = coordinate - rowHeight / 2

  if (!scaleWidth) {
    return null
  }

  if (pinned) {
    const area = getLabelsArea(chart)
    top = Math.max(area.top, Math.min(area.bottom - height, top))
  } else {
    const paneHeight =
      chart.chartElement.clientHeight - chartInstance.timeScale().height()

    if (coordinate < 0 || coordinate > paneHeight) {
      return null
    }
  }

  const font = `${fontSize}px ${layout.fontFamily}`
  const textWidth = Math.max(
    ...rows.map(text => getLabelWidth(text, font, fontSize))
  )

  fitPriceScale(chart.chartInstance, textWidth + 1)

  return {
    top: Math.round(top),
    // the whole price scale wide (from its border), text centered like the
    // scale's prices
    left: chart.chartElement.clientWidth - scaleWidth - 1,
    width: scaleWidth + 1,
    height,
    coordinate,
    fontSize,
    fontFamily: layout.fontFamily
  }
}

/**
 * the price scale is sized for its own (rounded) prices: wider for a label
 * (only grows, no back and forth when the price changes)
 */
function fitPriceScale(chartInstance: IChartApi, width: number) {
  if (width > (labelsWidths.get(chartInstance) || 0)) {
    labelsWidths.set(chartInstance, width)
    chartInstance.priceScale('right').applyOptions({ minimumWidth: width })
  }
}

/**
 * part of the chart where a label is fully visible (px from its top): under
 * the pane header when it floats over the chart, above the footer ("Chart
 * header at the bottom") and the time axis
 */
export function getLabelsArea(chart: Chart) {
  const chartElement = chart.chartElement
  let top = 0
  let bottom =
    chartElement.clientHeight - chart.chartInstance.timeScale().height()
  // faded out in fullscreen: labels may go where it was
  const header = store.state.app.headerHidden
    ? null
    : chartElement.parentElement.querySelector('.pane-header')

  if (header) {
    const chartTop = chartElement.getBoundingClientRect().top
    const rect = header.getBoundingClientRect()
    const headerTop = rect.top - chartTop
    const headerBottom = rect.bottom - chartTop

    // over the chart (not above it)
    if (rect.height && headerBottom > 0 && headerTop < bottom) {
      if (headerTop < bottom / 2) {
        top = headerBottom
      } else {
        bottom = headerTop
      }
    }
  }

  return { top, bottom }
}

/**
 * show a label element (class chart-price-label) as the box, hide it if null
 */
export function drawAxisLabel(element: HTMLElement, box: PriceLabelBox) {
  const style = element.style

  if (!box) {
    style.display = 'none'
    return
  }

  style.display = 'block'
  style.top = box.top + 'px'
  style.left = box.left + 'px'
  style.width = box.width + 'px'
  style.fontSize = box.fontSize + 'px'
  // one row per line (price, countdown), same height as a price label
  style.lineHeight =
    (box.rowHeight || box.fontSize * (1 + LABEL_PADDING_RATIO * 2)) + 'px'
  style.padding = '0'
  style.fontFamily = box.fontFamily
  style.backgroundColor = box.background
  style.color = box.color
  style.borderRadius = box.radius || ''
  element.textContent = box.text
}

function getLabelWidth(text: string, font: string, fontSize: number) {
  if (!measureContext) {
    measureContext = document.createElement('canvas').getContext('2d')
  }

  measureContext.font = font

  return Math.round(
    fontSize * LABEL_HORIZONTAL_PADDING_RATIO * 2 +
      // lightweight-charts measures digits 2-9 as 0 (widest) for stable labels
      Math.ceil(measureContext.measureText(text.replace(/[2-9]/g, '0')).width) +
      LABEL_TICK_LENGTH
  )
}

/**
 * The chart's last price box on the price axis (one element, built here, the
 * chart's own last value labels are disabled): price, and the candle close
 * countdown under it (unless disabled in settings), moving along with the price.
 *
 * - time bars: time left until the bar closes (mm:ss, hh:mm:ss or Xd HHh)
 * - tick / volume / bps bars: progress toward closing the bar (e.g. 37/100)
 */
export default class PriceLabel {
  private element: HTMLDivElement
  // hovered price (the chart's own crosshair label is off): over the live
  // price
  private crosshairElement: HTMLDivElement
  private crosshairY: number = null
  private crosshairRendered: string
  // indicators' last values (setting "last value"), in the middle of their
  // scale, one element per series
  private indicatorElements: { [key: string]: HTMLDivElement } = {}
  private indicatorsRendered: { [key: string]: string } = {}
  private frame: number
  private rendered: string
  private colorsCache: { [color: string]: string } = {}
  private glideState: {
    from: number
    start: number
    shown: number
    price: number
  } = null

  constructor(private chart: Chart) {}

  attach() {
    this.detach()

    this.element = document.createElement('div')
    this.element.className = 'chart-price-label'
    this.element.style.display = 'none'
    this.chart.chartElement.appendChild(this.element)

    this.crosshairElement = document.createElement('div')
    this.crosshairElement.className = 'chart-price-label -crosshair'
    this.crosshairElement.style.display = 'none'
    this.chart.chartElement.appendChild(this.crosshairElement)
    this.chart.chartInstance.subscribeCrosshairMove(this.onCrosshairMove)

    this.loop()
  }

  private onCrosshairMove = param => {
    this.crosshairY = param && param.point ? param.point.y : null
  }

  detach() {
    if (this.frame) {
      cancelAnimationFrame(this.frame)
      this.frame = null
    }

    if (this.element) {
      this.element.remove()
      this.element = null
    }

    if (this.crosshairElement) {
      this.crosshairElement.remove()
      this.crosshairElement = null

      if (this.chart.chartInstance) {
        this.chart.chartInstance.unsubscribeCrosshairMove(this.onCrosshairMove)
      }
    }

    for (const key in this.indicatorElements) {
      this.indicatorElements[key].remove()
    }

    this.indicatorElements = {}
    this.indicatorsRendered = {}
    this.rendered = null
    this.glideState = null
    this.crosshairRendered = null
    this.crosshairY = null
  }

  private loop = () => {
    const box = this.compute()
    const highLowLines = this.chart.highLowLines
    const alertLabels = this.chart.alertLabels
    const alertHits = this.chart.alertHits
    const hits = alertHits ? alertHits.labelBoxes() : []
    const alerts = alertLabels ? alertLabels.compute() : []

    // placed with the high, low and alert labels (in the order of the prices)
    const live = this.glide(
      highLowLines ? highLowLines.renderLabels(box, [...alerts, ...hits]) : box
    )

    this.render(live)
    alertLabels && alertLabels.render(alerts)
    alertHits && alertHits.renderLabels(hits)
    this.renderCrosshair(this.computeCrosshair())
    // kept clear of the live price and the high / low labels
    this.renderIndicators(
      [live, ...(highLowLines ? highLowLines.placed : [])].filter(Boolean)
    )
    this.frame = requestAnimationFrame(this.loop)
  }

  private renderIndicators(obstacles: PriceLabelBox[]) {
    const boxes = this.computeIndicators(obstacles)

    for (const key in boxes) {
      let element = this.indicatorElements[key]

      if (!element) {
        element = this.indicatorElements[key] = document.createElement('div')
        element.className = 'chart-price-label -indicator'
        this.chart.chartElement.appendChild(element)
      }

      const rendered = JSON.stringify(boxes[key])

      if (rendered !== this.indicatorsRendered[key]) {
        this.indicatorsRendered[key] = rendered
        drawAxisLabel(element, boxes[key])
      }
    }

    // gone (indicator removed, setting off, no value)
    for (const key in this.indicatorElements) {
      if (!boxes[key]) {
        this.indicatorElements[key].remove()
        delete this.indicatorElements[key]
        delete this.indicatorsRendered[key]
      }
    }
  }

  /**
   * last value of each series of the indicators showing it, grouped by price
   * scale: the scale's labels one under the other, centered on the middle of
   * the scale (not on the values: always inside the indicator's area)
   */
  private computeIndicators(obstacles: PriceLabelBox[] = []): {
    [key: string]: PriceLabelBox
  } {
    const boxes: { [key: string]: PriceLabelBox } = {}
    const chart = this.chart

    if (!chart.chartInstance) {
      return boxes
    }

    const priceApi = chart.getPriceApi()
    const scales: {
      [scaleId: string]: { key: string; text: string; color: string }[]
    } = {}
    const apis: { [scaleId: string]: ISeriesApi<SeriesType> } = {}

    for (const indicator of chart.loadedIndicators) {
      const options = indicator.options

      if (!options.lastValueVisible || options.visible === false) {
        continue
      }

      for (let i = 0; i < indicator.apis.length; i++) {
        const api = indicator.apis[i]

        if (api === priceApi) {
          continue
        }

        // volume: the total only (the delta bar, drawn first, has none)
        if (
          (indicator.libraryId === 'volume' || indicator.id === 'volume') &&
          i < indicator.apis.length - 1
        ) {
          continue
        }

        const seriesOptions = api.options() as any

        if (seriesOptions.visible === false) {
          continue
        }

        const bar = api.dataByIndex(
          Number.MAX_SAFE_INTEGER,
          MismatchDirection.NearestLeft
        ) as any
        const value =
          bar && (typeof bar.value === 'number' ? bar.value : bar.close)

        if (typeof value !== 'number' || isNaN(value)) {
          continue
        }

        const scaleId = seriesOptions.priceScaleId

        if (!scales[scaleId]) {
          scales[scaleId] = []
          apis[scaleId] = api
        }

        // histograms drawn downward (ex: longs liquidated): their amount
        const amount =
          api.seriesType() === 'Histogram' ? Math.abs(value) : value
        const isVolume =
          indicator.libraryId === 'volume' || indicator.id === 'volume'
        // amounts in dollars (price x size): volume, liquidations
        const isDollars =
          seriesOptions.priceFormat &&
          seriesOptions.priceFormat.type === 'volume'
        const color =
          bar.color ||
          seriesOptions.color ||
          seriesOptions.lineColor ||
          seriesOptions.upColor

        scales[scaleId].push({
          key: indicator.id + ':' + i,
          // volume in millions: whole millions (34M)
          text:
            (isDollars ? '$' : '') +
            (isVolume && Math.abs(amount) >= 1e6
              ? Math.round(amount / 1e6) + 'M'
              : api.priceFormatter().format(amount)),
          // dollar amounts: volume's green / red
          color: isDollars ? this.getVolumeColor(color) : color
        })
      }
    }

    const paneHeight =
      chart.chartElement.clientHeight - chart.chartInstance.timeScale().height()
    const area = getLabelsArea(chart)
    // one block per scale (its labels one under the other), wanted around the
    // middle of the scale
    const blocks: {
      top: number
      height: number
      rows: { key: string; box: PriceLabelBox }[]
    }[] = []

    for (const scaleId in scales) {
      const labels = scales[scaleId]
      const margins = apis[scaleId].priceScale().options().scaleMargins
      const middle =
        paneHeight * (margins.top + (1 - margins.top - margins.bottom) / 2)
      const first = getAxisLabelGeometry(chart, middle, [labels[0].text])

      if (!first) {
        continue
      }

      // whole pixels: rows of a fraction of a pixel would be rounded to
      // different heights on screen
      const rowHeight = Math.round(first.height)
      const height = rowHeight * labels.length
      const rows: { key: string; box: PriceLabelBox }[] = []

      labels.forEach((label, index) => {
        const geometry = getAxisLabelGeometry(chart, middle, [label.text])

        if (!geometry) {
          return
        }

        const background = this.getOpaqueColor(label.color)
        const last = index === labels.length - 1

        rows.push({
          key: label.key,
          box: {
            ...geometry,
            text: label.text,
            background,
            color: this.getContrastColor(background),
            height: rowHeight,
            rowHeight,
            // one block: rounded on its outer corners only
            radius:
              labels.length === 1
                ? ''
                : index === 0
                  ? '3px 3px 0 0'
                  : last
                    ? '0 0 3px 3px'
                    : '0'
          }
        })
      })

      blocks.push({
        top: Math.max(
          area.top,
          Math.min(area.bottom - height, middle - height / 2)
        ),
        height,
        rows
      })
    }

    // overlapping blocks go one under the other (above when there is no room
    // under), never over the live price or the high / low labels
    const placed = obstacles.map(box => ({ top: box.top, height: box.height }))

    blocks.sort((a, b) => a.top - b.top)

    for (const block of blocks) {
      block.top = this.findFreeTop(block.top, block.height, placed, area)
      placed.push(block)

      const rowHeight = block.height / block.rows.length

      block.rows.forEach(({ key, box }, index) => {
        boxes[key] = {
          ...box,
          top: Math.round(block.top) + rowHeight * index
        }
      })
    }

    return boxes
  }

  /**
   * closest top to the wanted one where a block of that height overlaps none
   * of the placed boxes (and stays in the labels area)
   */
  private findFreeTop(
    wanted: number,
    height: number,
    placed: { top: number; height: number }[],
    area: { top: number; bottom: number }
  ) {
    const overlaps = (top: number) =>
      top < area.top - 0.5 ||
      top + height > area.bottom + 0.5 ||
      placed.some(
        box => top < box.top + box.height - 0.5 && top + height > box.top + 0.5
      )

    if (!overlaps(wanted)) {
      return wanted
    }

    // candidates: right under or right above each placed box
    const candidates = placed
      .reduce(
        (tops, box) => tops.concat(box.top + box.height, box.top - height),
        []
      )
      .filter(top => !overlaps(top))
      .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))

    return candidates.length ? candidates[0] : wanted
  }

  private renderCrosshair(box: PriceLabelBox | null) {
    const key = box ? JSON.stringify(box) : ''

    if (key === this.crosshairRendered || !this.crosshairElement) {
      return
    }

    this.crosshairRendered = key
    drawAxisLabel(this.crosshairElement, box)
  }

  private computeCrosshair(): PriceLabelBox | null {
    const chartInstance = this.chart.chartInstance
    const api = chartInstance && this.chart.getPriceApi()

    if (this.crosshairY === null || !api) {
      return null
    }

    const price = api.coordinateToPrice(this.crosshairY)

    if (price === null) {
      return null
    }

    const geometry = getAxisLabelGeometry(this.chart, this.crosshairY, [
      api.priceFormatter().format(price)
    ])

    if (!geometry) {
      return null
    }

    const background = (chartInstance.options().crosshair.horzLine as any)
      .labelBackgroundColor

    return {
      ...geometry,
      text: api.priceFormatter().format(price),
      background,
      color: this.getContrastColor(background)
    }
  }

  private render(box: PriceLabelBox | null) {
    const key = box ? JSON.stringify(box) : ''

    if (key === this.rendered || !this.element) {
      return
    }

    this.rendered = key
    drawAxisLabel(this.element, box)
  }

  private compute(): PriceLabelBox | null {
    const chartInstance = this.chart.chartInstance
    const paneState = store.state[this.chart.paneId] as ChartPaneState

    if (!chartInstance || !paneState) {
      return null
    }

    const api = this.chart.getPriceApi()

    if (!api) {
      return null
    }

    const options = api.options() as any

    if (options.visible === false) {
      return null
    }

    // charts only have the right price scale (plus the time scale)
    if (options.priceScaleId !== 'right') {
      return null
    }

    const bar = api.dataByIndex(
      Number.MAX_SAFE_INTEGER,
      MismatchDirection.NearestLeft
    ) as any

    if (!bar) {
      return null
    }

    const price = typeof bar.close === 'number' ? bar.close : bar.value

    if (typeof price !== 'number') {
      return null
    }

    const coordinate = api.priceToCoordinate(price)

    if (coordinate === null) {
      return null
    }

    const priceText = formatLabelPrice(api, price)
    // countdown under the price (always on)
    const countdownText = this.getText()
    // hidden when the price is off screen
    const geometry = getAxisLabelGeometry(this.chart, coordinate, [
      priceText,
      countdownText
    ])

    if (!geometry) {
      return null
    }

    // candles: volume's green / red by the candle's direction
    const background =
      typeof bar.open === 'number'
        ? this.getOpaqueColor(
            bar.open <= bar.close ? VOLUME_UP_COLOR : VOLUME_DOWN_COLOR
          )
        : this.getLabelColor(options, bar)

    // dotted line in the label's color
    if (options.priceLineColor !== background) {
      api.applyOptions({ priceLineColor: background })
    }

    return {
      ...geometry,
      text: countdownText ? priceText + '\n' + countdownText : priceText,
      background,
      color: this.getContrastColor(background),
      price
    }
  }

  /**
   * calm moves: a new price slides the label there (eased, restarting from
   * where it is on every tick), a scroll or zoom (same price) moves it at once
   */
  private glide(box: PriceLabelBox | null): PriceLabelBox | null {
    if (!box) {
      this.glideState = null
      return box
    }

    const now = performance.now()
    const state = this.glideState

    if (!state) {
      this.glideState = {
        from: box.top,
        start: 0,
        shown: box.top,
        price: box.price
      }
      return box
    }

    if (box.price !== state.price) {
      state.from = state.shown
      state.start = now
      state.price = box.price
    }

    const t = Math.min(1, (now - state.start) / GLIDE_DURATION)
    const eased = 1 - Math.pow(1 - t, 3)

    state.shown = t >= 1 ? box.top : state.from + (box.top - state.from) * eased

    return { ...box, top: Math.round(state.shown * 2) / 2 }
  }

  private getText(): string {
    const { type, timeframe } = this.chart

    if (!timeframe) {
      return null
    }

    if (type === 'time') {
      return this.getTimeLeft(timeframe)
    }

    const renderer = this.chart.activeRenderer

    if (!renderer) {
      return null
    }

    if (type === 'tick') {
      return `${renderer.bar.cbuy + renderer.bar.csell}/${timeframe}`
    }

    if (type === 'vol') {
      return `${formatAmount(renderer.bar.vbuy + renderer.bar.vsell)}/${formatAmount(timeframe)}`
    }

    if (type === 'bps') {
      return `${Math.round(this.getBpsMove())}/${timeframe} bps`
    }

    return null
  }

  private getTimeLeft(timeframe: number): string {
    const now = Date.now() / 1000
    const isOdd = this.chart.isOddTimeframe
    const barStart = floorTimestampToTimeframe(now, timeframe, isOdd)
    let barEnd = barStart + timeframe

    if (isOdd) {
      // odd timeframes restart at every day open
      barEnd = Math.min(barEnd, Math.floor(now / DAY) * DAY + DAY)
    }

    const left = Math.max(0, Math.ceil(barEnd - now))
    const days = Math.floor(left / DAY)
    const hours = Math.floor((left % DAY) / 3600)
    const minutes = Math.floor((left % 3600) / 60)
    const seconds = left % 60
    const pad = (n: number) => n.toString().padStart(2, '0')

    if (days) {
      return `${days}d ${pad(hours)}h`
    }

    if (hours) {
      return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    }

    return `${pad(minutes)}:${pad(seconds)}`
  }

  /**
   * same computation as the bps grouping (see grouping.ts)
   */
  private getBpsMove(): number {
    const renderer = this.chart.activeRenderer
    let sum = 0
    let count = 0

    for (const identifier in renderer.sources) {
      const source = renderer.sources[identifier]

      if (!this.chart.marketsFilters[identifier] || source.open === null) {
        continue
      }

      sum += source.close
      count++
    }

    if (!count || !renderer.bar.close) {
      return 0
    }

    return (
      Math.abs((sum / count - renderer.bar.close) / renderer.bar.close) * 10000
    )
  }

  /**
   * same color as lightweight-charts' last value label
   */
  /**
   * volume's green or red for a green-ish or red-ish color
   */
  private getVolumeColor(color: string): string {
    if (!color) {
      return color
    }

    const [r, g] = splitColorCode(color)

    return g > r ? VOLUME_UP_COLOR : VOLUME_DOWN_COLOR
  }

  private getLabelColor(options: any, bar: any): string {
    if (bar.color) {
      return bar.color
    }

    if (typeof bar.open === 'number') {
      return bar.open <= bar.close ? options.upColor : options.downColor
    }

    return options.lineColor || options.color || options.topLineColor
  }

  // translucent colors (ex: volume total, 50%) as seen on the page
  // background: labels touching each other, no line showing through
  private getOpaqueColor(color: string): string {
    if (!color || !/^rgba/.test(color)) {
      return color
    }

    const background = splitColorCode(
      getComputedStyle(this.chart.chartElement)
        .getPropertyValue('--theme-background-base')
        .trim() || 'rgb(0,0,0)'
    )

    return joinRgba(splitColorCode(color, background).slice(0, 3))
  }

  private getContrastColor(background: string): string {
    if (!background) {
      return 'white'
    }

    if (!this.colorsCache[background]) {
      const [r, g, b] = splitColorCode(background)
      // same weights as lightweight-charts' generateContrastColors
      const grayscale = 0.199 * r + 0.687 * g + 0.114 * b
      this.colorsCache[background] = grayscale > 160 ? 'black' : 'white'
    }

    return this.colorsCache[background]
  }
}
