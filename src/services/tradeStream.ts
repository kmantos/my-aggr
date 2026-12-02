import Vue from 'vue'

/**
 * which pane is maximized (double tap): that chart shows the live trades
 * stream (see ChartTradesStream.vue)
 */
class TradeStream {
  state = Vue.observable({ maximizedPaneId: null as string })

  setMaximized(paneId: string) {
    this.state.maximizedPaneId = paneId
  }
}

export default new TradeStream()
