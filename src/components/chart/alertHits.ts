import { MismatchDirection } from 'lightweight-charts'
import { MarketAlert } from '@/services/alertService'
import { floorTimestampToTimeframe } from '@/utils/helpers'
import { ACCENT_COLOR, ALERT_LINE_COLOR } from '@/utils/constants'
import {
  drawAxisLabel,
  formatLabelPrice,
  getAxisLabelGeometry
} from './priceLabel'
import type Chart from './chart'

// sweep along the line and ripples from where the price touched it
const SWEEP_DURATION = 60 * 1000
// hit marker on the candle and "✓ hit" label, then the line shatters
const HIT_DURATION = 5 * 60 * 1000
const SHATTER_DURATION = 1400
// one sweep: from the touch point to both ends and back
const SWEEP_PERIOD = 4000
// a wave of 3 rings
const RIPPLE_PERIOD = 2000
const RIPPLE_STAGGER = 180
const RIPPLE_LIFE = 1200
const RIPPLE_RADIUS = 60
const FADE = 400
const HIT_COLOR = '#ffc53d'
const SVG_NS = 'http://www.w3.org/2000/svg'

interface AlertHit {
  key: string
  price: number
  // ms
  triggeredAt: number
  // the candle that hit the line (chart time, seconds)
  time: number
  label: HTMLDivElement
  shatter?: Shard[]
}

interface Shard {
  x: number
  vx: number
  vy: number
  spin: number
  delay: number
}

function easeInOut(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

function clamp01(t: number) {
  return Math.max(0, Math.min(1, t))
}

/**
 * A triggered alert's line stays on the chart for 5 minutes: for the first
 * minute a light sweeps back and forth along it and rings ripple from the hit
 * candle, an amber marker on that candle and a teal "✓ hit" label on the price
 * axis stay the whole 5 minutes, then the line shatters and is gone.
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

    // "✓ hit" takes the place of the line's price on the axis
    const line = this.chart.getPriceApi()?.getPriceLine(alert.price)

    if (line) {
      line.applyOptions({ axisLabelVisible: false })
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
    const api = this.chart.getPriceApi()
    const timeframe = this.chart.timeframe
    const last = api
      ? (api.dataByIndex(
          Number.MAX_SAFE_INTEGER,
          MismatchDirection.NearestLeft
        ) as any)
      : null
    const lastTime = last ? (last.time as number) : null

    // time bars: the candle of the hit (it may be before the last one when hit
    // while away)
    if (this.chart.type === 'time' && timeframe) {
      const time = floorTimestampToTimeframe(
        triggeredAt / 1000,
        timeframe,
        this.chart.isOddTimeframe
      )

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

      if (elapsed >= HIT_DURATION && !hit.shatter) {
        this.shatter(hit, width)
      }

      if (hit.shatter && elapsed >= HIT_DURATION + SHATTER_DURATION) {
        this.drop(hit)
        continue
      }

      if (y === null || !api) {
        drawAxisLabel(hit.label, null)
        continue
      }

      let x: number = null

      if (hit.time !== null) {
        x = timeScale.timeToCoordinate(hit.time as any)
      }

      if (hit.shatter) {
        drawAxisLabel(hit.label, null)
        markup += this.drawShatter(hit, y, elapsed - HIT_DURATION)
        continue
      }

      // fade in, fade out before the shatter
      const opacity = Math.min(
        clamp01(elapsed / FADE),
        clamp01((HIT_DURATION - elapsed) / FADE)
      )

      if (elapsed < SWEEP_DURATION) {
        // calmer as the minute ends
        const strength = clamp01((SWEEP_DURATION - elapsed) / 3000)
        const origin = x !== null && x >= 0 && x <= width ? x : width - 1

        markup += this.drawRipples(origin, y, elapsed, strength)
        markup += this.drawSweep(origin, y, width, elapsed, strength)
      }

      if (x !== null && x >= 0 && x <= width) {
        markup += this.drawMarker(api, hit, x, y, width, opacity)
      }

      this.drawLabel(hit, y, opacity)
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

  private drawSweep(
    x: number,
    y: number,
    width: number,
    elapsed: number,
    strength: number
  ) {
    const phase = (elapsed % SWEEP_PERIOD) / SWEEP_PERIOD
    // out to the ends then back to the touch point
    const d = easeInOut(phase < 0.5 ? phase * 2 : (1 - phase) * 2)
    const left = x - d * x
    const right = x + d * (width - x)
    let markup = ''

    for (const head of [left, right]) {
      const trail = Math.min(48, Math.abs(head - x))
      const from = head < x ? head + trail : head - trail
      const gradient = head < x ? 'l' : 'r'

      markup += `<line x1="${from}" x2="${head}" y1="${y}" y2="${y}" stroke="url(#chart-alert-trail-${gradient})" stroke-width="2" opacity="${strength}"/>`
      markup += `<circle cx="${head}" cy="${y}" r="3.5" fill="#fff" opacity="${strength}" filter="url(#chart-alert-glow)"/>`
    }

    return (
      `<defs><filter id="chart-alert-glow" x="-200%" y="-200%" width="500%" height="500%"><feDropShadow dx="0" dy="0" stdDeviation="2.5" flood-color="${ACCENT_COLOR}"/></filter>` +
      `<linearGradient id="chart-alert-trail-l"><stop offset="0" stop-color="${ACCENT_COLOR}"/><stop offset="1" stop-color="${ACCENT_COLOR}" stop-opacity="0"/></linearGradient>` +
      `<linearGradient id="chart-alert-trail-r"><stop offset="0" stop-color="${ACCENT_COLOR}" stop-opacity="0"/><stop offset="1" stop-color="${ACCENT_COLOR}"/></linearGradient></defs>` +
      markup
    )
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

  // teal "✓ hit" over the alert's price on the axis
  private drawLabel(hit: AlertHit, y: number, opacity: number) {
    const geometry = getAxisLabelGeometry(this.chart, y, ['✓ hit'])

    drawAxisLabel(
      hit.label,
      geometry && {
        ...geometry,
        text: '✓ hit',
        background: ACCENT_COLOR,
        color: '#0b0e17'
      }
    )

    hit.label.style.opacity = opacity.toFixed(3)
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

      markup += `<line x1="${cx - 3}" x2="${cx + 3}" y1="${cy}" y2="${cy}" stroke="${ALERT_LINE_COLOR}" stroke-width="1.5" opacity="${(
        1 - life
      ).toFixed(3)}" transform="rotate(${(shard.spin * t).toFixed(
        1
      )} ${cx} ${cy})"/>`
    }

    return markup
  }
}
