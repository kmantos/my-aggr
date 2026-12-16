import { MismatchDirection } from 'lightweight-charts'
import store from '@/store'
import { formatAmount, getMarketProduct } from '@/services/productsService'
import { ChartPaneState, Threshold } from '@/store/panesSettings/chart'
import { Trade } from '@/types/types'
import { floorTimestampToTimeframe } from '@/utils/helpers'
import type Chart from './chart'

type BubbleCategory = 'spot' | 'futures' | 'liquidations'

interface Bubble {
  // ms: placed by it on time charts (any timeframe: its candle, where in
  // the candle)
  timestamp: number
  // the live candle when it came (chart time, seconds): placed by it on the
  // other charts (ticks, volume...)
  time: number
  price: number
  amount: number
  side: 'buy' | 'sell'
  liquidation: boolean
  // spot, futures or liquidations: only the same kind merge
  category: BubbleCategory
  // index of the amount reached in its list (bigger bubble for each)
  step: number
  // ms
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
// amber, apart from the sells' red (and a second ring, drawBubble)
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
 * Very big trades of the chart's markets as bubbles at their candle and
 * price (chart settings > Stream > Bubbles): sized by the amount reached in
 * their list, green buys, red sells, orange liquidations. The fill is a
 * one minute countdown (a pie that empties), once it is empty the bubble
 * pops.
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
    let time: number = null

    for (let i = 0; i < trades.length; i++) {
      const trade = trades[i]
      const market = trade.exchange + ':' + trade.pair

      if (markets.indexOf(market) === -1) {
        continue
      }

      const category = this.getCategory(trade, market)
      const thresholds = this.getThresholds(category)

      if (!thresholds || !thresholds.length) {
        continue
      }

      const step = getStep(trade.amount, thresholds)

      if (step === null) {
        continue
      }

      if (time === null) {
        time = this.getLastTime()

        if (time === null) {
          return
        }
      }

      const price = trade.avgPrice || trade.price

      // same kind on top of another one of the live candle: one bubble with
      // the total (its clock starts again)
      const merged = this.findOverlap(trade, category, price, step, time)

      if (merged) {
        const amount = merged.amount + trade.amount

        merged.price =
          (merged.price * merged.amount + price * trade.amount) / amount
        merged.amount = amount
        merged.step = Math.max(merged.step, getStep(amount, thresholds) ?? 0)
        merged.bornAt = Date.now() - GROW
        continue
      }

      this.bubbles.push({
        timestamp: trade.timestamp || Date.now(),
        time,
        price,
        amount: trade.amount,
        side: trade.side,
        liquidation: !!trade.liquidation,
        category,
        step,
        bornAt: Date.now()
      })
    }

    if (this.bubbles.length > MAX_BUBBLES) {
      this.bubbles.splice(0, this.bubbles.length - MAX_BUBBLES)
    }

    if (this.bubbles.length) {
      this.start()
    }
  }

  // a live bubble of the same side (or liquidation) on the same candle that
  // the new one would cover
  private findOverlap(
    trade: Trade,
    category: BubbleCategory,
    price: number,
    step: number,
    time: number
  ) {
    const api = this.chart.getPriceApi()
    const y = api && api.priceToCoordinate(price)

    if (y === null || y === undefined) {
      return null
    }

    const now = Date.now()

    for (const bubble of this.bubbles) {
      if (
        bubble.time !== time ||
        bubble.category !== category ||
        bubble.side !== trade.side ||
        now - bubble.bornAt >= LIFETIME
      ) {
        continue
      }

      const other = api.priceToCoordinate(bubble.price)

      if (
        other !== null &&
        Math.abs(other - y) < getRadius(bubble.step) + getRadius(step)
      ) {
        return bubble
      }
    }

    return null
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

    // the oldest keep their place, a newer one that would cover another
    // moves right next to it (each amount stays readable)
    for (const bubble of this.bubbles) {
      let x = this.getX(bubble, timeScale)
      const y = api ? api.priceToCoordinate(bubble.price) : null

      if (x === null || y === null) {
        continue
      }

      const r = getRadius(bubble.step) + (bubble.liquidation ? 4 : 0)

      for (let pass = 0; pass < 4; pass++) {
        let moved = false

        for (const other of placed) {
          const gap = r + other.r + 2
          const dy = y - other.y

          if (Math.abs(dy) < gap && Math.abs(x - other.x) < gap) {
            const dx = Math.sqrt(gap * gap - dy * dy)

            if (Math.abs(x - other.x) < dx - 0.5) {
              x = other.x + dx
              moved = true
            }
          }
        }

        if (!moved) {
          break
        }
      }

      placed.push({ bubble, x, y, r })
    }

    // the big ones first: the smaller ones stay visible over them
    placed.sort(
      (a, b) =>
        b.bubble.step - a.bubble.step || a.bubble.bornAt - b.bubble.bornAt
    )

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
    const radius = getRadius(bubble.step)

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
        ? `<circle cx="${x}" cy="${y}" r="${radiusText}" fill="${color}" fill-opacity="0.5"/>`
        : `<path d="M${x} ${y} L${x} ${(y - r).toFixed(
            1
          )} A${radiusText} ${radiusText} 0 ${angle > Math.PI ? 1 : 0} 1 ${(
            x +
            Math.sin(angle) * r
          ).toFixed(1)} ${(y - Math.cos(angle) * r).toFixed(
            1
          )} Z" fill="${color}" fill-opacity="0.5"/>`
    let markup =
      `<g>` +
      // dark base: the candles under it don't show through
      `<circle cx="${x}" cy="${y}" r="${radiusText}" fill="#0b0e17" fill-opacity="0.85"/>` +
      `<circle cx="${x}" cy="${y}" r="${radiusText}" fill="${color}" fill-opacity="0.15" stroke="${color}" stroke-width="1.5"/>` +
      pie +
      // liquidation: a second ring outside, told apart from a sell at once
      (bubble.liquidation
        ? `<circle cx="${x}" cy="${y}" r="${(r + 3.5).toFixed(
            1
          )}" fill="none" stroke="${color}" stroke-width="1.5"/>`
        : '')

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

function getRadius(step: number) {
  return 15 + step * 7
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
