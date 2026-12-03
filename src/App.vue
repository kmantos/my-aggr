<template>
  <div
    v-if="isBooted"
    id="app"
    :class="{
      '-auto-hide-headers': autoHideHeaders,
      '-auto-hide-names': autoHideNames,
      '-large-headers': largeHeaders,
      '-chart-footer': chartHeaderAtBottom,
      '-light': theme === 'light'
    }"
  >
    <Loader v-if="isLoading" />
    <Notices />
    <div class="app__wrapper">
      <Menu />

      <div class="app__layout">
        <Panes />
      </div>
    </div>
  </div>
  <div id="app" v-else>
    <div class="app__loader d-flex -column">
      <div v-if="showStuck" class="px8 py8">
        💡 Stuck here ?
        <button class="btn -text" @click="resetAndReload">
          reset everything
        </button>
      </div>
      <Loader />
    </div>
  </div>
</template>

<script lang="ts">
import { Component, Vue } from 'vue-property-decorator'

import aggregatorService from './services/aggregatorService'
import paneActions from './utils/paneActions'

import Loader from '@/components/framework/Loader.vue'
import Notices from '@/components/framework/Notices.vue'
import Menu from '@/components/Menu.vue'

import Panes from '@/components/panes/Panes.vue'

import { Notice } from '@/store/app'

import workspacesService from '@/services/workspacesService'
import { formatMarketPrice } from '@/services/productsService'
import dialogService from '@/services/dialogService'
import importService from '@/services/importService'

@Component({
  name: 'App',
  components: {
    Menu,
    Notices,
    Panes,
    Loader
  },
  watch: {
    '$store.state.panes.marketsListeners'(newMarkets, previousMarkets) {
      if (newMarkets !== previousMarkets) {
        this.refreshMainMarkets(newMarkets)
      }
    }
  }
})
export default class App extends Vue {
  price: string = null
  showStuck = false

  private mainPrices: { [marketKey: string]: number }
  private mainMarkets: string[]
  private stuckTimeout: number
  private mainPair: string
  // coin of the main pair (ex: BTC for BTCUSD), shown in the tab title
  private mainCoin: string

  get isBooted() {
    const isBooted = this.$store.state.app && this.$store.state.app.isBooted

    clearTimeout(this.stuckTimeout)

    if (!isBooted) {
      this.showStuck = false
      this.stuckTimeout = setTimeout(() => {
        this.showStuck = true
      }, 15000) as unknown as number
    }

    return isBooted
  }

  get isLoading() {
    return this.$store.state.app.isLoading
  }

  get theme() {
    return this.$store.state.settings.theme
  }

  get autoHideHeaders() {
    return this.$store.state.settings.autoHideHeaders
  }

  get autoHideNames() {
    return this.$store.state.settings.autoHideNames
  }

  get largeHeaders() {
    return this.$store.state.settings.largeHeaders
  }

  get chartHeaderAtBottom() {
    return this.$store.state.settings.chartHeaderAtBottom
  }

  async mounted() {
    aggregatorService.on('notice', (notice: Notice) => {
      this.$store.dispatch('app/showNotice', notice)
    })
    document.addEventListener('keydown', this.onDocumentKeyPress)
    document.addEventListener('click', this.onInfoIconClick, true)

    this.bindDropFile()
    this.startUpdatingPrice()
  }

  beforeDestroy() {
    document.removeEventListener('click', this.onInfoIconClick, true)
    this.unbindDropFile()
    this.stopUpdatingPrice()
  }

  // info icons: a tap shows the tooltip (phones), and inside a checkbox's
  // label it doesn't (un)check the checkbox
  onInfoIconClick(event: MouseEvent) {
    const target = event.target as HTMLElement

    const icon =
      target && target.closest && (target.closest('.icon-info') as any)

    if (!icon) {
      return
    }

    if (icon.closest('label')) {
      event.preventDefault()
    }

    // phones (no hover): the tooltip opens on tap and closes on the next
    // tap elsewhere
    if (icon._tippy && window.matchMedia('(hover: none)').matches) {
      icon._tippy.set({ trigger: 'manual', hideOnClick: true })
      icon._tippy.show()
    }
  }

  updatePrice(tickers) {
    const prices = []

    for (const marketKey of this.mainMarkets) {
      if (tickers[marketKey]) {
        this.mainPrices[marketKey] = tickers[marketKey].price
      }

      if (this.mainPrices[marketKey]) {
        prices.push(this.mainPrices[marketKey])
      }
    }

    // same price as the main chart, else as the chart computes it
    const price = this.getMainChartPrice() || this.getAveragePrice(prices)

    if (price) {
      this.price = formatMarketPrice(price, this.mainPair)

      window.document.title = this.mainCoin + ' ' + this.formatTitlePrice(price)
    } else {
      this.price = null

      window.document.title = this.mainCoin || 'Crypto'
    }
  }

  /**
   * price of the first chart showing the main pair (its big price)
   */
  getMainChartPrice() {
    const { layout, panes } = this.$store.state.panes

    for (const item of layout) {
      const pane = panes[item.i]

      if (
        pane &&
        pane.type === 'chart' &&
        pane.markets.some(market => this.mainMarkets.indexOf(market) !== -1)
      ) {
        let price: number = null

        paneActions.emit('price', pane.id, (chartPrice: number) => {
          price = chartPrice
        })

        return price
      }
    }

    return null
  }

  /**
   * average price without the markets more than 1% away from the median (a
   * wrong or stale price pulled the whole average), as the chart does
   */
  getAveragePrice(prices: number[]) {
    if (!prices.length) {
      return null
    }

    const sorted = prices.slice().sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    const kept =
      prices.length < 3
        ? prices
        : prices.filter(price => Math.abs(price - median) / median <= 0.01)

    return kept.reduce((sum, price) => sum + price, 0) / kept.length
  }

  /**
   * tab title price: BTC as a whole number, other coins 1 decimal max
   * (coins under $1 keep their precision, ex: PEPE 0.0000123)
   */
  formatTitlePrice(price: number) {
    if (this.mainCoin === 'BTC') {
      return Math.round(price).toString()
    }

    if (price >= 1) {
      return (Math.round(price * 10) / 10).toString()
    }

    return formatMarketPrice(price, this.mainPair)
  }

  // tab title: main coin and its price (the site icon stays the same)
  startUpdatingPrice() {
    aggregatorService.on('tickers', this.updatePrice)
  }

  stopUpdatingPrice() {
    aggregatorService.off('tickers', this.updatePrice)
    this.price = null
  }

  onDocumentKeyPress(event: KeyboardEvent) {
    if (!this.isBooted) {
      return
    }

    const activeElement = document.activeElement as HTMLElement

    if (
      this.$store.state.app.showTimeframeDialog ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      activeElement.tagName === 'INPUT' ||
      activeElement.tagName === 'TEXTAREA' ||
      activeElement.tagName === 'SELECT' ||
      activeElement.isContentEditable
    ) {
      return
    }

    event = event || (window.event as any)

    if (/^[0-9]$/i.test(event.key)) {
      this.$store.dispatch('app/showTimeframe')
    }
  }

  async resetAndReload() {
    const response = await dialogService.confirm({
      title: 'Reset app',
      message: 'Are you sure ?',
      ok: 'Reset settings',
      cancel: workspacesService.workspace
        ? 'Download workspace ' + workspacesService.workspace.id
        : 'Cancel'
    })

    if (response === true) {
      await workspacesService.reset()
      window.location.reload()
    } else if (response === false && workspacesService.workspace) {
      workspacesService.downloadWorkspace()
    }
  }

  bindDropFile() {
    document.body.addEventListener('drop', this.handleDrop)
    document.body.addEventListener('dragover', this.handleDrop)
  }

  unbindDropFile() {
    document.body.removeEventListener('drop', this.handleDrop)
    document.body.removeEventListener('dragover', this.handleDrop)
  }
  async handleDrop(event) {
    event.preventDefault()

    if (event.type !== 'drop') {
      return false
    }

    if (!event.dataTransfer.files || !event.dataTransfer.files.length) {
      return
    }

    for (const file of event.dataTransfer.files) {
      try {
        await importService.importAnything(file)
      } catch (error) {
        this.$store.dispatch('app/showNotice', {
          title: error.message,
          type: 'error',
          timeout: 60000
        })
      }
    }
  }
  refreshMainMarkets(markets) {
    const marketsByNormalizedPair = {}
    for (const id in markets) {
      const pair = markets[id].local
      if (!marketsByNormalizedPair[pair]) {
        marketsByNormalizedPair[pair] = 0
      }

      marketsByNormalizedPair[pair] += markets[id].listeners
    }

    this.mainPair = Object.keys(marketsByNormalizedPair).sort(
      (a, b) => marketsByNormalizedPair[b] - marketsByNormalizedPair[a]
    )[0]

    this.mainMarkets = Object.keys(markets)
      .filter(id => markets[id].local === this.mainPair)
      .map(id => markets[id].exchange + ':' + markets[id].pair)

    const mainMarket = Object.values(markets).find(
      (market: any) => market.local === this.mainPair
    ) as any
    this.mainCoin = (mainMarket && mainMarket.base) || this.mainPair

    this.mainPrices = {}
  }
}
</script>
