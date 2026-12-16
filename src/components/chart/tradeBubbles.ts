import { MismatchDirection } from 'lightweight-charts'
import store from '@/store'
import { formatAmount, getMarketProduct } from '@/services/productsService'
import { ChartPaneState, Threshold } from '@/store/panesSettings/chart'
import { Trade } from '@/types/types'
import { floorTimestampToTimeframe } from '@/utils/helpers'
import type Chart from './chart'

type BubbleCategory = 'spot' | 'futures' | 'liquidations'
// one live bubble each: liquidations (both sides), buys, sells
type BubbleBucket = 'liquidations' | 'buy' | 'sell'

interface Bubble {
  // ms: placed by it on time charts (any timeframe: its candle, where in
  // the candle)
  timestamp: number
  // the live candle when it came (chart time, seconds): placed by it on the
  // other charts (ticks, volume...)
  time: number
  // where the trade that started it was (it stays there)
  price: number
  // total of the trades it ate
  amount: number
  count: number
  side: 'buy' | 'sell'
  liquidation: boolean
  bucket: BubbleBucket
  // kind of the trade that started it: its amounts size the bubble
  category: BubbleCategory
  // ms, the last trade it ate (the clock starts again)
  bornAt: number
  // the pop's droplets (angle, speed)
  drops?: { angle: number; speed: number }[]
}

// the border runs out in a minute, then the bubble pops
export const BUBBLE_LIFETIME = 60 * 1000
const LIFETIME = BUBBLE_LIFETIME
const GROW = 250
const POP = 450
// a busy market: the oldest ones go first
const MAX_BUBBLES = 60
// amber, apart from the sells' red
const LIQUIDATION_COLOR = '#ffb31a'
const SVG_NS = 'http://www.w3.org/2000/svg'

function clamp01(t: number) {
  return Math.max(0, Math.min(1, t))
}

function easeOutBack(t: number) {
  const c = 1.70158

  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2)
}

/**
 * Very big trades of the chart's markets as bubbles (chart settings > Stream
 * > Bubbles): a single trade reaching its kind's bubble amount starts one at
 * its candle and price, then that bubble eats every next trade of its bucket
 * that the stream shows (green buys, red sells, orange liquidations of both
 * sides: one live bubble each, catching whole liquidation cascades). Each
 * trade it eats adds to its total (bigger at each amount of the starter's
 * list) and starts its one minute clock again (a pie that empties); once
 * empty the bubble pops.
 */
export default class TradeBubbles {
  private bubbles: Bubble[] = []
  private svg: SVGSVGElement
  private frame: number
  private categories: { [market: string]: BubbleCategory } = {}
  private colors: { buy: string; sell: string; at: number }

  constructor(private chart: Chart) {}

  private get state(): ChartPaneState {
    return store.state[this.chart.paneId] as ChartPaneState
  }

  addTrades(trades: Trade[]) {
    const state = this.state

    if (!state || !state.bubbles || !this.chart.chartInstance) {
      return
    }

    const pane = store.state.panes.panes[this.chart.paneId]
    const markets = pane ? pane.markets : []
    const now = Date.now()
    let time: number = null
    let changed = false

    for (let i = 0; i < trades.length; i++) {
      const trade = trades[i]
      const market = trade.exchange + ':' + trade.pair

      if (markets.indexOf(market) === -1) {
        continue
      }

      const category = this.getCategory(trade, market)
      const thresholds = this.getThresholds(category)

      // that kind's bubbles are off
      if (!thresholds || !thresholds.length) {
        continue
      }

      const bucket: BubbleBucket = trade.liquidation
        ? 'liquidations'
        : trade.side
      const live = this.getLive(bucket, now)

      // a live bubble of its bucket eats every trade the stream shows (and
      // its clock starts again)
      if (live) {
        if (
          getStep(trade.amount, thresholds) === null &&
          !this.isStreamSized(trade.amount, category)
        ) {
          continue
        }

        live.amount += trade.amount
        live.count++
        live.bornAt = now - GROW
        changed = true
        continue
      }

      // else a single trade reaching its kind's bubble amount starts one
      if (getStep(trade.amount, thresholds) === null) {
        continue
      }

      if (time === null) {
        time = this.getLastTime()

        if (time === null) {
          return
        }
      }

      this.bubbles.push({
        timestamp: trade.timestamp || now,
        time,
        price: trade.avgPrice || trade.price,
        amount: trade.amount,
        count: 1,
        side: trade.side,
        liquidation: !!trade.liquidation,
        bucket,
        category,
        bornAt: now
      })
      changed = true
    }

    if (this.bubbles.length > MAX_BUBBLES) {
      this.bubbles.splice(0, this.bubbles.length - MAX_BUBBLES)
    }

    if (changed && this.bubbles.length) {
      this.start()
    }
  }

  // the bubble of that bucket still counting down (not popping)
  private getLive(bucket: BubbleBucket, now: number) {
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const bubble = this.bubbles[i]

      if (bubble.bucket === bucket && now - bubble.bornAt < LIFETIME) {
        return bubble
      }
    }

    return null
  }

  // the stream shows it (Trades sub tab amounts of its kind)
  private isStreamSized(amount: number, category: BubbleCategory) {
    const state = this.state
    const thresholds =
      category === 'spot'
        ? state.streamShowSpot && state.streamSpot
        : category === 'futures'
          ? state.streamShowFutures && state.streamFutures
          : state.streamShowLiquidations && state.streamLiquidations

    return !!(
      thresholds &&
      thresholds.length &&
      getStep(amount, thresholds) !== null
    )
  }

  // size: the total against the amounts of the kind that started it
  private getRadius(bubble: Bubble) {
    const thresholds = this.getThresholds(bubble.category)

    return getTotalRadius(bubble.amount, thresholds)
  }

  clear() {
    this.bubbles = []
    this.stop()
  }

  private getCategory(trade: Trade, market: string): BubbleCategory {
    if (trade.liquidation) {
      return 'liquidations'
    }

    if (!this.categories[market]) {
      const product =
        store.state.panes.marketsListeners[market] ||
        getMarketProduct(trade.exchange, trade.pair)

      this.categories[market] =
        product && product.type === 'spot' ? 'spot' : 'futures'
    }

    return this.categories[market]
  }

  private getThresholds(category: BubbleCategory): Threshold[] {
    const state = this.state

    switch (category) {
      case 'spot':
        return state.bubbleShowSpot !== false ? state.bubbleSpot : null
      case 'futures':
        return state.bubbleShowFutures !== false ? state.bubbleFutures : null
      default:
        return state.bubbleShowLiquidations !== false
          ? state.bubbleLiquidations
          : null
    }
  }

  // the live candle: the trade is in it
  private getLastTime(): number {
    const api = this.chart.getPriceApi()
    const last = api
      ? (api.dataByIndex(
          Number.MAX_SAFE_INTEGER,
          MismatchDirection.NearestLeft
        ) as any)
      : null

    return last ? (last.time as number) : null
  }

  private start() {
    if (!this.svg) {
      this.svg = document.createElementNS(SVG_NS, 'svg')
      this.svg.setAttribute('class', 'chart-trade-bubbles')
      this.chart.chartElement.appendChild(this.svg)
    }

    if (!this.frame) {
      this.frame = requestAnimationFrame(this.loop)
    }
  }

  private stop() {
    if (this.frame) {
      cancelAnimationFrame(this.frame)
      this.frame = null
    }

    if (this.svg) {
      this.svg.remove()
      this.svg = null
    }
  }

  private loop = () => {
    this.frame = null

    if (!this.bubbles.length || !this.chart.chartInstance) {
      this.stop()
      return
    }

    this.draw()

    if (this.bubbles.length) {
      this.frame = requestAnimationFrame(this.loop)
    } else {
      this.stop()
    }
  }

  // the stream's colors, else the app's buy / sell colors (read once a second)
  private getColors() {
    const now = Date.now()

    if (!this.colors || now - this.colors.at > 1000) {
      const state = this.state
      const style = getComputedStyle(document.documentElement)

      this.colors = {
        buy:
          state.streamBuyColor ||
          style.getPropertyValue('--theme-buy-base').trim() ||
          '#16c784',
        sell:
          state.streamSellColor ||
          style.getPropertyValue('--theme-sell-base').trim() ||
          '#ea3943',
        at: now
      }
    }

    return this.colors
  }

  private draw() {
    const chart = this.chart
    const api = chart.getPriceApi()
    const timeScale = chart.chartInstance.timeScale()
    const width =
      chart.chartElement.clientWidth -
      chart.chartInstance.priceScale('right').width()
    const height = chart.chartElement.clientHeight - timeScale.height()
    const now = Date.now()
    const colors = this.getColors()
    let markup = ''

    this.svg.setAttribute('width', String(Math.max(0, width)))
    this.svg.setAttribute('height', String(Math.max(0, height)))

    this.bubbles = this.bubbles.filter(
      bubble => now - bubble.bornAt < LIFETIME + POP
    )

    const placed: { bubble: Bubble; x: number; y: number; r: number }[] = []
    // the header and stats row cover the chart there
    const insets = chart.getOverlayInsets()

    // the oldest keep their place, a newer one that would cover another
    // moves right next to it, or left (each amount stays readable)
    for (const bubble of this.bubbles) {
      let x = this.getX(bubble, timeScale)
      let y = api ? api.priceToCoordinate(bubble.price) : null

      if (x === null || y === null) {
        continue
      }

      const r = this.getRadius(bubble)

      // whole inside the candles' area: a price off the visible range (or
      // under the header) puts it at the edge, a live candle by the price
      // axis keeps it left of it
      y = Math.max(
        insets.top + r + 2,
        Math.min(height - insets.bottom - r - 2, y)
      )
      x = Math.min(x, width - r - 2)
      x = findFreeX(x, y, r, placed, width)

      placed.push({ bubble, x, y, r })
    }

    // the big ones first: the smaller ones stay visible over them
    placed.sort((a, b) => b.r - a.r || a.bubble.bornAt - b.bubble.bornAt)

    for (const { bubble, x, y } of placed) {
      if (x < -40 || x > width + 40) {
        continue
      }

      const color = bubble.liquidation ? LIQUIDATION_COLOR : colors[bubble.side]

      markup += this.drawBubble(bubble, x, y, color, now)
    }

    this.svg.innerHTML = markup
  }

  /**
   * time charts: at the trade's candle in the current timeframe, as far in
   * it as the trade was in its time (a 10:37 trade on 1h candles: a bit
   * right of the 10:00 candle's middle)
   */
  private getX(bubble: Bubble, timeScale: any): number {
    const chart = this.chart
    const timeframe = chart.timeframe

    if (chart.type === 'time' && timeframe) {
      const seconds = bubble.timestamp / 1000
      const start = floorTimestampToTimeframe(
        seconds,
        timeframe,
        chart.isOddTimeframe
      )
      // bars are in the chart's timezone
      const x = timeScale.timeToCoordinate(start + chart.timezoneOffset)

      if (x !== null) {
        const spacing = timeScale.options().barSpacing || 6
        const offset = Math.max(0, Math.min(1, (seconds - start) / timeframe))

        return x + (offset - 0.5) * spacing
      }
    }

    return timeScale.timeToCoordinate(bubble.time as any)
  }

  private drawBubble(
    bubble: Bubble,
    x: number,
    y: number,
    color: string,
    now: number
  ) {
    const age = now - bubble.bornAt
    const radius = this.getRadius(bubble)

    // popped: a ring that grows and fades, droplets flying out
    if (age >= LIFETIME) {
      const t = clamp01((age - LIFETIME) / POP)

      if (!bubble.drops) {
        bubble.drops = Array.from({ length: 8 }, (_, i) => ({
          angle: (i / 8) * Math.PI * 2 + Math.random() * 0.4,
          speed: 0.6 + Math.random() * 0.5
        }))
      }

      let markup =
        `<g opacity="${(1 - t).toFixed(3)}">` +
        `<circle cx="${x}" cy="${y}" r="${(radius * (1 + t * 0.6)).toFixed(
          1
        )}" fill="none" stroke="${color}" stroke-width="${(2 * (1 - t)).toFixed(
          2
        )}"/>`

      for (const drop of bubble.drops) {
        const distance = radius * (1 + t * 1.2 * drop.speed)

        markup += `<circle cx="${(x + Math.cos(drop.angle) * distance).toFixed(
          1
        )}" cy="${(y + Math.sin(drop.angle) * distance).toFixed(
          1
        )}" r="${(2 * (1 - t) + 0.5).toFixed(2)}" fill="${color}"/>`
      }

      return markup + '</g>'
    }

    // grows in, then its fill is the clock: it empties like a pie,
    // clockwise from the top, the outline stays
    const r = radius * easeOutBack(clamp01(age / GROW))
    const left = 1 - age / LIFETIME
    const label = '$' + String(formatAmount(bubble.amount)).replace(/\s+/g, '')
    // inside the circle (about 0.6em a character)
    const fontSize = Math.max(
      8,
      Math.min(r * 0.5, (r * 1.6) / (label.length * 0.6))
    ).toFixed(1)
    const radiusText = r.toFixed(1)
    const angle = left * Math.PI * 2
    const pie =
      left >= 0.999
        ? `<circle cx="${x}" cy="${y}" r="${radiusText}" fill="${color}" fill-opacity="0.4"/>`
        : `<path d="M${x} ${y} L${x} ${(y - r).toFixed(
            1
          )} A${radiusText} ${radiusText} 0 ${angle > Math.PI ? 1 : 0} 1 ${(
            x +
            Math.sin(angle) * r
          ).toFixed(1)} ${(y - Math.cos(angle) * r).toFixed(
            1
          )} Z" fill="${color}" fill-opacity="0.4"/>`
    let markup =
      `<g>` +
      // dark base: the candles under it don't show through
      `<circle cx="${x}" cy="${y}" r="${radiusText}" fill="#0b0e17" fill-opacity="0.68"/>` +
      `<circle cx="${x}" cy="${y}" r="${radiusText}" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="1.5"/>` +
      pie

    // the amount, once grown in
    if (r >= 12) {
      markup += `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-size="${fontSize}" font-weight="700" fill="#fff" stroke="#0b0e17" stroke-width="3" stroke-linejoin="round" paint-order="stroke">${label}</text>`
    }

    return markup + '</g>'
  }
}

/**
 * the trade gets a bubble on its chart (bubbles on, its list on, from the
 * list's first amount)
 */
export function isBubbleTrade(
  state: ChartPaneState,
  category: BubbleCategory,
  amount: number
) {
  if (!state || !state.bubbles) {
    return false
  }

  const thresholds = {
    spot: state.bubbleShowSpot !== false && state.bubbleSpot,
    futures: state.bubbleShowFutures !== false && state.bubbleFutures,
    liquidations:
      state.bubbleShowLiquidations !== false && state.bubbleLiquidations
  }[category]

  return !!(
    thresholds &&
    thresholds.length &&
    getStep(amount, thresholds) !== null
  )
}

/**
 * where a bubble covers none of the placed ones: its own spot, else the
 * closest spot touching one of them (right or left) that is free and left of
 * the price axis
 */
function findFreeX(
  x: number,
  y: number,
  r: number,
  placed: { x: number; y: number; r: number }[],
  width: number
) {
  const isFree = (cx: number) =>
    placed.every(other => {
      const gap = r + other.r + 2

      return Math.hypot(cx - other.x, y - other.y) >= gap - 0.5
    })
  const candidates = [x]

  for (const other of placed) {
    const gap = r + other.r + 2
    const dy = y - other.y

    if (Math.abs(dy) < gap) {
      const dx = Math.sqrt(gap * gap - dy * dy)

      candidates.push(other.x + dx, other.x - dx)
    }
  }

  candidates.sort((a, b) => Math.abs(a - x) - Math.abs(b - x))

  const inside = candidates.find(cx => cx + r <= width && isFree(cx))

  if (inside !== undefined) {
    return inside
  }

  const free = candidates.find(isFree)

  return free !== undefined ? free : x
}

function getRadius(step: number) {
  return 15 + step * 7
}

// a total: the step reached in the list (no maximum: a total isn't one
// trade), then a little bigger each time it doubles past the last amount,
// up to 24px more
function getTotalRadius(amount: number, thresholds: Threshold[]) {
  if (!thresholds || !thresholds.length) {
    return getRadius(0)
  }

  let step = 0

  for (let i = 1; i < thresholds.length; i++) {
    if (amount >= thresholds[i].amount) {
      step = i
    }
  }

  const last = thresholds[thresholds.length - 1].amount
  const extra =
    step === thresholds.length - 1 && amount > last
      ? Math.min(24, Math.log2(amount / last) * 8)
      : 0

  return getRadius(step) + extra
}

// index of the amount reached in the list, null below the first one (or
// above a maximum)
function getStep(amount: number, thresholds: Threshold[]) {
  const last = thresholds[thresholds.length - 1]

  if (amount < thresholds[0].amount || (last.max && amount > last.amount)) {
    return null
  }

  let step = 0

  for (let i = 1; i < thresholds.length; i++) {
    if (amount >= thresholds[i].amount) {
      step = i
    }
  }

  return step
}
