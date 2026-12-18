import store from '@/store'
import { formatAmount, getMarketProduct } from '@/services/productsService'
import { ChartPaneState, Threshold } from '@/store/panesSettings/chart'
import { Trade } from '@/types/types'
import type Chart from './chart'

type BubbleCategory = 'spot' | 'futures' | 'liquidations'
// one live counter each: liquidations (both sides), buys, sells
type BubbleBucket = 'liquidations' | 'buy' | 'sell'

interface Bubble {
  // total of the trades it ate
  amount: number
  count: number
  bucket: BubbleBucket
  // ms, the last trade it ate (the clock starts again)
  bornAt: number
}

// the background runs out in a minute, then the pill goes
export const BUBBLE_LIFETIME = 60 * 1000
const LIFETIME = BUBBLE_LIFETIME
// fading out once the time is over
const POP = 450
// always in this order (they don't swap places)
const BUCKETS: BubbleBucket[] = ['buy', 'sell', 'liquidations']
const LIQUIDATION_COLOR = '#ffb31a'
// px between the current candle and the pills (on its left)
const GAP = 48

/**
 * Very big trades of the chart's markets as pills one below the other on
 * the left of the current candle (chart settings > Stream > Big trades): a single trade reaching its
 * kind's amount starts one, then it eats every next trade of its bucket that
 * the stream shows (green buys, red sells, orange liquidations of both
 * sides: one pill each, catching whole liquidation cascades). Each trade it
 * eats adds to its total (live) and starts its one minute clock again: its
 * colored background shrinks from right to left, once it is gone the pill
 * goes.
 */
export default class TradeBubbles {
  private bubbles: Bubble[] = []
  private container: HTMLElement
  private pills: { [bucket in BubbleBucket]?: HTMLElement } = {}
  // pills zooming (true: another zoom queued)
  private pulsing = new Map<HTMLElement, boolean>()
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
    let changed = false

    for (let i = 0; i < trades.length; i++) {
      const trade = trades[i]
      const market = trade.exchange + ':' + trade.pair

      if (markets.indexOf(market) === -1) {
        continue
      }

      const category = this.getCategory(trade, market)
      const thresholds = this.getThresholds(category)

      // that kind's counters are off
      if (!thresholds || !thresholds.length) {
        continue
      }

      const bucket: BubbleBucket = trade.liquidation
        ? 'liquidations'
        : trade.side
      const live = this.getLive(bucket, now)

      // a live counter of its bucket eats every trade the stream shows (and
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
        live.bornAt = now
        changed = true
        continue
      }

      // else a single trade reaching its kind's amount starts one
      if (getStep(trade.amount, thresholds) === null) {
        continue
      }

      // the previous one of that bucket still fading out: replaced
      this.bubbles = this.bubbles.filter(bubble => bubble.bucket !== bucket)
      this.bubbles.push({
        amount: trade.amount,
        count: 1,
        bucket,
        bornAt: now
      })
      changed = true
    }

    if (changed) {
      this.start()
    }
  }

  // the counter of that bucket still counting down (not fading out)
  private getLive(bucket: BubbleBucket, now: number) {
    for (const bubble of this.bubbles) {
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

  private start() {
    if (!this.container) {
      this.container = document.createElement('div')
      this.container.className = 'chart-trade-pills'
      this.chart.chartElement.appendChild(this.container)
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

    if (this.container) {
      this.container.remove()
      this.container = null
    }

    this.pills = {}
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

  private getPill(bucket: BubbleBucket) {
    if (!this.pills[bucket]) {
      const pill = document.createElement('div')

      pill.className = 'chart-trade-pills__pill -' + bucket
      pill.innerHTML =
        '<i class="chart-trade-pills__time"></i>' +
        '<b class="chart-trade-pills__amount"></b>' +
        '<small class="chart-trade-pills__count"></small>'
      this.pills[bucket] = pill
    }

    return this.pills[bucket]
  }

  private draw() {
    const now = Date.now()
    const colors = this.getColors()

    this.bubbles = this.bubbles.filter(
      bubble => now - bubble.bornAt < LIFETIME + POP
    )

    const shown: HTMLElement[] = []

    for (const bucket of BUCKETS) {
      const bubble = this.bubbles.find(other => other.bucket === bucket)

      if (!bubble) {
        continue
      }

      const pill = this.getPill(bucket)
      const age = now - bubble.bornAt
      const left = Math.max(0, 1 - age / LIFETIME)
      const color =
        bucket === 'liquidations' ? LIQUIDATION_COLOR : colors[bucket]
      const amount =
        '$' + String(formatAmount(bubble.amount)).replace(/\s+/g, '')
      const count = '×' + bubble.count

      pill.style.setProperty('--pill-color', color)
      pill.style.setProperty('--pill-left', left.toFixed(4))
      pill.style.opacity =
        age >= LIFETIME ? String(1 - (age - LIFETIME) / POP) : ''

      const [, amountElement, countElement] = Array.from(pill.children)

      if (amountElement.textContent !== amount) {
        amountElement.textContent = amount
      }

      if (countElement.textContent !== count) {
        const previous = Number(pill.dataset.count) || 0

        countElement.textContent = count
        pill.dataset.count = String(bubble.count)

        // it ate another trade: a quick zoom (not when it just started)
        if (previous && bubble.count > previous) {
          this.pulse(pill)
        }
      }

      shown.push(pill)
    }

    // in the bucket order, only the live ones
    const children = Array.from(this.container.children)

    if (
      children.length !== shown.length ||
      children.some((child, index) => child !== shown[index])
    ) {
      this.container.replaceChildren(...shown)
    }

    this.place()
  }

  /**
   * zoom and back; trades coming in during one only queue the next, so a
   * burst of them pulses steadily instead of jittering
   */
  private pulse(pill: HTMLElement) {
    if (!pill.animate) {
      return
    }

    if (this.pulsing.has(pill)) {
      this.pulsing.set(pill, true)
      return
    }

    this.pulsing.set(pill, false)

    const animation = pill.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.18)', offset: 0.35 },
        { transform: 'scale(1)' }
      ],
      { duration: 350, easing: 'ease-out' }
    )
    const end = () => {
      const again = this.pulsing.get(pill)

      this.pulsing.delete(pill)

      if (again && pill.isConnected) {
        this.pulse(pill)
      }
    }

    animation.onfinish = end
    animation.oncancel = end
  }

  // one below the other on the left of the current candle (a wide gap),
  // centered on it, always inside the candles area
  private place() {
    const box = this.chart.getLastCandlePlacement()
    const style = this.container.style

    if (!box) {
      style.display = 'none'
      return
    }

    style.display = ''
    style.fontSize = box.fontSize + 'px'

    const width = this.container.offsetWidth
    const height = this.container.offsetHeight
    // left of the candle, a wide gap away (kept inside the candles area)
    const left = Math.max(box.left, box.x - GAP - width)
    // centered on the candle (between its high and low)
    const top = Math.max(
      box.top,
      Math.min(box.bottom - height, (box.high + box.low) / 2 - height / 2)
    )

    style.left = left + 'px'
    style.top = top + 'px'
  }
}

/**
 * the trade starts a counter on its chart (counters on, its list on, from
 * the list's first amount)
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
