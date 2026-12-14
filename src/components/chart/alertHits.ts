import { MismatchDirection } from 'lightweight-charts'
import { MarketAlert } from '@/services/alertService'
import { floorTimestampToTimeframe } from '@/utils/helpers'
import { ACCENT_COLOR, ALERT_HIT_DURATION } from '@/utils/constants'
import {
  drawAxisLabel,
  formatLabelPrice,
  getAxisLabelGeometry,
  PriceLabelBox
} from './priceLabel'
import type Chart from './chart'

// ripples from the candle that touched the line
const RIPPLE_DURATION = 60 * 1000
// hit marker on the candle and "✓ 48000" label, then the line shatters
const HIT_DURATION = ALERT_HIT_DURATION
const SHATTER_DURATION = 1400
// a wave of 3 rings
const RIPPLE_PERIOD = 2000
const RIPPLE_STAGGER = 180
const RIPPLE_LIFE = 1200
const RIPPLE_RADIUS = 60
const FADE = 400
const HIT_COLOR = '#ffc53d'
const SVG_NS = 'http://www.w3.org/2000/svg'
// check in a circle, in the label's text color
const CHECK_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="width:1.05em;height:1.05em;vertical-align:-0.16em"><circle cx="12" cy="12" r="10"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>'

interface AlertHit {
  key: string
  price: number
  // ms
  triggeredAt: number
  // ms: the line shatters (5 minutes later, or when its toast is closed)
  endAt: number
  // the candle that hit the line (chart time, seconds)
  time: number
  label: HTMLDivElement
  // last label drawn (redrawn when it changes only)
  rendered?: string
  // label at the alert's price, placed with the other labels before it is
  // drawn (labelBoxes, renderLabels)
  box?: PriceLabelBox
  opacity?: number
  boxText?: string
  shatter?: Shard[]
}

interface Shard {
  x: number
  vx: number
  vy: number
  spin: number
  delay: number
}

function clamp01(t: number) {
  return Math.max(0, Math.min(1, t))
}

/**
 * A triggered alert's line stays on the chart for 5 minutes: for the first
 * minute rings ripple from the hit candle, an amber marker on that candle and
 * a teal "✓ <price>" label on the price axis stay the whole 5 minutes, then the
 * line shatters and is gone (at once when the alert's toast is closed).
 */
export default class AlertHits {
  private hits: { [key: string]: AlertHit } = {}
  private svg: SVGSVGElement
  private frame: number

  constructor(private chart: Chart) {}

  static isRecent(alert: MarketAlert) {
    return (
      alert &&
      alert.triggered &&
      alert.triggeredAt &&
      !alert.hitDismissed &&
      Date.now() - alert.triggeredAt < HIT_DURATION
    )
  }

  /**
   * start the effects of a triggered alert (also when the chart is redrawn
   * during its 5 minutes: they pick up where they were)
   */
  add(alert: MarketAlert) {
    const key = alert.market + ':' + alert.price

    if (!AlertHits.isRecent(alert)) {
      return
    }

    // teal line, "✓ <price>" takes the place of its price on the axis
    const line = this.chart.getPriceApi()?.getPriceLine(alert.price)

    if (line) {
      line.applyOptions({ axisLabelVisible: false, color: ACCENT_COLOR })
    }

    if (this.hits[key]) {
      return
    }

    const label = document.createElement('div')
    label.className = 'chart-price-label -alert-hit'
    label.style.display = 'none'
    this.chart.chartElement.appendChild(label)

    this.hits[key] = {
      key,
      price: alert.price,
      triggeredAt: alert.triggeredAt,
      endAt: alert.triggeredAt + HIT_DURATION,
      time: this.getHitTime(alert.triggeredAt),
      label
    }

    this.start()
  }

  /**
   * alert deleted or re-armed: effects gone at once (the line is handled by
   * the chart)
   */
  remove(market: string, price: number) {
    const hit = this.hits[market + ':' + price]

    if (hit) {
      this.drop(hit)
    }
  }

  /**
   * alert toast closed: the line shatters now, like after its 5 minutes
   */
  finish(market: string, price: number) {
    const hit = this.hits[market + ':' + price]

    if (hit && !hit.shatter) {
      hit.endAt = Math.min(hit.endAt, Date.now())
    }
  }

  has(market: string, price: number) {
    return !!this.hits[market + ':' + price]
  }

  clear() {
    for (const key in this.hits) {
      this.drop(this.hits[key])
    }

    this.stop()
  }

  private drop(hit: AlertHit) {
    hit.label.remove()
    delete this.hits[hit.key]
  }

  private start() {
    if (!this.svg) {
      this.svg = document.createElementNS(SVG_NS, 'svg')
      this.svg.setAttribute('class', 'chart-alert-hits')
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

  private getHitTime(triggeredAt: number) {
    const chart = this.chart
    const api = chart.getPriceApi()
    const timeframe = chart.timeframe
    const last = api
      ? (api.dataByIndex(
          Number.MAX_SAFE_INTEGER,
          MismatchDirection.NearestLeft
        ) as any)
      : null
    const lastTime = last ? (last.time as number) : null

    // time bars: the candle of the hit (it may be before the last one when hit
    // while away)
    if (chart.type === 'time' && timeframe) {
      const time =
        floorTimestampToTimeframe(
          triggeredAt / 1000,
          timeframe,
          chart.isOddTimeframe
        ) +
        // bars are in the chart's timezone
        chart.timezoneOffset

      return lastTime !== null ? Math.min(time, lastTime) : time
    }

    return lastTime
  }

  private loop = () => {
    this.frame = null

    if (!Object.keys(this.hits).length || !this.chart.chartInstance) {
      this.stop()
      return
    }

    this.draw()
    this.frame = requestAnimationFrame(this.loop)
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
    let markup = ''

    this.svg.setAttribute('width', String(Math.max(0, width)))
    this.svg.setAttribute('height', String(Math.max(0, height)))

    for (const key in this.hits) {
      const hit = this.hits[key]
      const elapsed = now - hit.triggeredAt
      const y = api ? api.priceToCoordinate(hit.price) : null

      if (now >= hit.endAt && !hit.shatter) {
        this.shatter(hit, width)
      }

      if (hit.shatter && now >= hit.endAt + SHATTER_DURATION) {
        this.drop(hit)
        continue
      }

      if (y === null || !api) {
        hit.box = null
        continue
      }

      let x: number = null

      if (hit.time !== null) {
        x = timeScale.timeToCoordinate(hit.time as any)
      }

      if (hit.shatter) {
        hit.box = null
        markup += this.drawShatter(hit, y, now - hit.endAt)
        continue
      }

      // fade in, fade out before the shatter
      const opacity = Math.min(
        clamp01(elapsed / FADE),
        clamp01((hit.endAt - now) / FADE)
      )

      // on the hit candle (none while it is scrolled out of view)
      if (x !== null && x >= 0 && x <= width) {
        if (elapsed < RIPPLE_DURATION) {
          // calmer as the minute ends
          const strength = clamp01((RIPPLE_DURATION - elapsed) / 3000)

          markup += this.drawRipples(x, y, elapsed, strength * opacity)
        }

        markup += this.drawMarker(api, hit, x, y, width, opacity)
      }

      this.computeLabel(hit, y, opacity)
    }

    this.svg.innerHTML = markup

    if (!Object.keys(this.hits).length) {
      this.stop()
    }
  }

  private drawRipples(x: number, y: number, elapsed: number, strength) {
    let markup = ''
    const wave = elapsed % RIPPLE_PERIOD

    for (let i = 0; i < 3; i++) {
      const t = (wave - i * RIPPLE_STAGGER) / RIPPLE_LIFE

      if (t <= 0 || t >= 1) {
        continue
      }

      const eased = 1 - Math.pow(1 - t, 3)
      const r = 2 + eased * (RIPPLE_RADIUS - 2)

      markup += `<circle cx="${x}" cy="${y}" r="${r.toFixed(
        1
      )}" fill="none" stroke="${ACCENT_COLOR}" stroke-width="${(
        2 *
        (1 - t)
      ).toFixed(2)}" opacity="${((1 - t) * 0.8 * strength).toFixed(3)}"/>`
    }

    return markup
  }

  // amber triangle on the hit candle pointing at the line, the price above it
  private drawMarker(
    api,
    hit: AlertHit,
    x: number,
    y: number,
    width: number,
    opacity: number
  ) {
    const text = formatLabelPrice(api, hit.price)
    const textX = Math.max(24, Math.min(width - 24, x))

    return (
      `<g opacity="${opacity.toFixed(3)}">` +
      `<path d="M${x} ${y - 3} l-6 -9 h12 z" fill="${HIT_COLOR}"/>` +
      `<text x="${textX}" y="${y - 16}" text-anchor="middle" font-size="11" font-weight="700" fill="${HIT_COLOR}">${text}</text>` +
      `</g>`
    )
  }

  /**
   * labels of the hits on screen, placed with the live price, high / low and
   * alert labels (priceLabel.ts), then drawn by renderLabels
   */
  labelBoxes(): PriceLabelBox[] {
    const boxes: PriceLabelBox[] = []

    for (const key in this.hits) {
      const box = this.hits[key].box

      if (box) {
        // a copy: moved by the placement
        boxes.push({ ...box, hitKey: key } as PriceLabelBox)
      }
    }

    return boxes
  }

  /**
   * @param boxes labelBoxes, placed
   */
  renderLabels(boxes: PriceLabelBox[]) {
    const placed: { [key: string]: PriceLabelBox } = {}

    for (const box of boxes) {
      placed[(box as any).hitKey] = box
    }

    for (const key in this.hits) {
      const hit = this.hits[key]
      const box = hit.box && placed[key]
      const rendered = box ? JSON.stringify(box) : ''

      hit.label.style.opacity = (hit.opacity || 0).toFixed(3)

      if (rendered === hit.rendered) {
        continue
      }

      hit.rendered = rendered
      drawAxisLabel(hit.label, box)

      if (box) {
        hit.label.innerHTML = CHECK_ICON + ' ' + hit.boxText
      }
    }
  }

  // teal "(✓) <price>" at the alert's price on the axis (a check in a circle,
  // drawn: the same on every device), the time left before the line shatters
  // under it (m:ss, like the live price's candle countdown)
  private computeLabel(hit: AlertHit, y: number, opacity: number) {
    const left = Math.max(0, Math.ceil((hit.endAt - Date.now()) / 1000))
    const countdown =
      Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
    const api = this.chart.getPriceApi()
    // the alert's price, as on its line's axis label
    const price = api ? api.priceFormatter().format(hit.price) : hit.price
    // sized with room for the icon (about 2 characters wide)
    const geometry = getAxisLabelGeometry(this.chart, y, [
      '00 ' + price,
      countdown
    ])

    hit.opacity = opacity
    hit.boxText = price + '\n' + countdown
    hit.box = geometry && {
      ...geometry,
      text: hit.boxText,
      price: hit.price,
      background: ACCENT_COLOR,
      color: '#0b0e17'
    }
  }

  // the dashed line breaks into its dashes, they fall and spin away
  private shatter(hit: AlertHit, width: number) {
    const shards: Shard[] = []
    const x = this.chart.chartInstance
      .timeScale()
      .timeToCoordinate(hit.time as any)
    const origin = x !== null ? x : width

    for (let left = 0; left < width; left += 12) {
      const distance = Math.abs(left - origin) / Math.max(1, width)

      shards.push({
        x: left,
        vx: (Math.random() - 0.5) * 60,
        vy: -20 - Math.random() * 40,
        spin: (Math.random() - 0.5) * 540,
        // breaks from the hit candle outwards
        delay: distance * 300
      })
    }

    hit.shatter = shards

    const line = this.chart.getPriceApi()?.getPriceLine(hit.price)

    if (line) {
      this.chart.getPriceApi().removePriceLine(line)
    }
  }

  private drawShatter(hit: AlertHit, y: number, elapsed: number) {
    let markup = ''

    for (const shard of hit.shatter) {
      const t = Math.max(0, elapsed - shard.delay) / 1000
      const life = clamp01(
        (elapsed - shard.delay) / (SHATTER_DURATION - shard.delay)
      )
      const dx = shard.vx * t
      const dy = shard.vy * t + 0.5 * 260 * t * t
      const cx = shard.x + 3 + dx
      const cy = y + dy

      markup += `<line x1="${cx - 3}" x2="${cx + 3}" y1="${cy}" y2="${cy}" stroke="${ACCENT_COLOR}" stroke-width="1.5" opacity="${(
        1 - life
      ).toFixed(3)}" transform="rotate(${(shard.spin * t).toFixed(
        1
      )} ${cx} ${cy})"/>`
    }

    return markup
  }
}
