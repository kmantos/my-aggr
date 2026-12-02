import Vue from 'vue'

/**
 * Live trades stream over a maximized chart (double tap): the trades panes
 * (hidden while a chart is maximized) send the rows they would draw, the
 * chart shows them like a stream chat (see ChartTradesStream.vue)
 */

export interface StreamTrade {
  exchange: string
  pair: string
  price: number
  amount: number
  side: 'buy' | 'sell'
  liquidation: boolean
  background: string
  color: string
}

type Listener = (trade: StreamTrade) => void

class TradeStream {
  state = Vue.observable({ maximizedPaneId: null as string })

  private listeners: Listener[] = []
  // a single trades pane feeds the stream (no duplicates with several panes)
  private sourcePaneId: string = null

  get active() {
    return this.listeners.length > 0
  }

  setMaximized(paneId: string) {
    this.state.maximizedPaneId = paneId
    this.sourcePaneId = null
  }

  on(listener: Listener) {
    this.listeners.push(listener)
  }

  off(listener: Listener) {
    this.listeners = this.listeners.filter(fn => fn !== listener)
  }

  push(paneId: string, trade: StreamTrade) {
    if (!this.sourcePaneId) {
      this.sourcePaneId = paneId
    } else if (this.sourcePaneId !== paneId) {
      return
    }

    for (const listener of this.listeners) {
      listener(trade)
    }
  }

  // a trades pane went away: the next one becomes the source
  release(paneId: string) {
    if (this.sourcePaneId === paneId) {
      this.sourcePaneId = null
    }
  }
}

export default new TradeStream()
