import store from '@/store'
import alertService from '@/services/alertService'
import { ALERT_LINE_COLOR } from '@/utils/constants'
import {
  drawAxisLabel,
  formatLabelPrice,
  getAxisLabelGeometry,
  PriceLabelBox
} from './priceLabel'
import type Chart from './chart'

// dark text on the light alerts gray (like the high / low labels)
const LABEL_TEXT_COLOR = 'black'

/**
 * Prices of the chart's alerts on the price scale, drawn here (not by the
 * chart) so they are placed with the live price and the high / low labels:
 * one next to the other in price order, never over each other.
 * Settings > Data > alert labels turns them on or off.
 * Hit alerts show their own "✓ price" label instead (alertHits.ts).
 */
export default class AlertLabels {
  private elements: { [price: string]: HTMLDivElement } = {}
  private rendered: { [price: string]: string } = {}

  constructor(private chart: Chart) {}

  /**
   * labels of the alerts on screen, at their prices (placed later with the
   * other labels, see HighLowLines.renderLabels)
   */
  compute(): PriceLabelBox[] {
    const chart = this.chart
    const api = chart.chartInstance && chart.getPriceApi()

    if (
      !api ||
      !store.state.settings.showAlertsLabel ||
      (api.options() as any).priceScaleId !== 'right'
    ) {
      return []
    }

    const boxes: PriceLabelBox[] = []
    const prices: { [price: string]: boolean } = {}

    for (const market of chart.marketsIndexes) {
      for (const alert of alertService.alerts[market] || []) {
        if (alert.triggered || prices[alert.price]) {
          continue
        }

        prices[alert.price] = true

        const coordinate = api.priceToCoordinate(alert.price)

        if (coordinate === null) {
          continue
        }

        const text = formatLabelPrice(api, alert.price)
        // hidden when the price is off screen
        const geometry = getAxisLabelGeometry(chart, coordinate, [text])

        if (geometry) {
          boxes.push({
            ...geometry,
            text,
            price: alert.price,
            background: ALERT_LINE_COLOR,
            color: LABEL_TEXT_COLOR
          })
        }
      }
    }

    return boxes
  }

  render(boxes: PriceLabelBox[]) {
    const shown: { [price: string]: boolean } = {}

    for (const box of boxes) {
      const key = String(box.price)
      let element = this.elements[key]

      shown[key] = true

      if (!element) {
        element = this.elements[key] = document.createElement('div')
        element.className = 'chart-price-label -alert'
        this.chart.chartElement.appendChild(element)
      }

      const rendered = JSON.stringify(box)

      if (rendered !== this.rendered[key]) {
        this.rendered[key] = rendered
        drawAxisLabel(element, box)
      }
    }

    // gone (alert removed or hit, price off screen, setting off)
    for (const key in this.elements) {
      if (!shown[key]) {
        this.remove(key)
      }
    }
  }

  detach() {
    for (const key in this.elements) {
      this.remove(key)
    }
  }

  private remove(key: string) {
    this.elements[key].remove()
    delete this.elements[key]
    delete this.rendered[key]
  }
}
