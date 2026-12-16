import { Workspace } from '@/types/types'
import { IDBPDatabase, IDBPTransaction } from 'idb'
import { AggrDB } from './workspacesService'
import {
  getMarketProduct,
  isAllowedQuote,
  parseMarket,
  QUOTE_CURRENCIES
} from './productsService'
import { MarketAlert } from './alertService'
import defaultSettings from '@/store/defaultSettings.json'
import defaultPanes from '@/store/defaultPanes.json'
import { cleanPersistedState } from '@/utils/persistedState'
import { growIntoFreeSpace } from '@/utils/grid'
import { IS_CAR_BROWSER, isDesktopDevice } from '@/utils/constants'
import { overlaps } from '@/utils/priceScales'

export const databaseUpgrades = {
  0: (db: IDBPDatabase<any>) => {
    console.debug(`[idb] create idb stores`)

    const workspacesStore = db.createObjectStore('workspaces', {
      keyPath: 'id'
    })

    workspacesStore.createIndex('name', 'name')

    const seriesStore = db.createObjectStore('series', {
      keyPath: 'id'
    })

    seriesStore.createIndex('name', 'name')

    db.createObjectStore('products', {
      keyPath: 'exchange'
    })

    db.createObjectStore('gifs', {
      keyPath: 'slug'
    })
  },
  1: (db: IDBPDatabase<AggrDB>) => {
    ;(db as any).deleteObjectStore('series')

    const indicatorsStore = db.createObjectStore('indicators', {
      keyPath: 'id'
    })

    indicatorsStore.createIndex('name', 'name')
  },
  2: (db: IDBPDatabase<AggrDB>) => {
    db.createObjectStore('presets', {
      keyPath: 'name'
    })
  },
  3: (db: IDBPDatabase<AggrDB>) => {
    db.createObjectStore('sounds', {
      keyPath: 'name'
    })
    db.createObjectStore('colors', {
      autoIncrement: true
    })
  },
  5: async (db: IDBPDatabase<AggrDB>) => {
    db.createObjectStore('alerts', {
      keyPath: 'market'
    })
  },
  7: async (db: IDBPDatabase<AggrDB>, tx: IDBPTransaction<AggrDB>) => {
    const objectStore = tx.objectStore('alerts')
    const markets = (await objectStore.getAllKeys()) as any

    for (const market of markets) {
      const [exchange, pair] = parseMarket(market)
      const { local } = getMarketProduct(exchange, pair, true)

      const record = (await objectStore.get(market)) as any

      let alerts: MarketAlert[]

      if (record.prices) {
        alerts = record.prices.map(price => ({
          price,
          market: local,
          active: true
        }))
      } else {
        alerts = record.alerts.map(alert => ({
          ...alert,
          market: local
        }))
      }

      alerts = alerts.filter(alert => alert.price >= 0)

      await (objectStore as any).delete(market)

      if (alerts.length) {
        await (objectStore as any).put({
          market: local,
          alerts
        })
      }
    }
  },
  8: async (db: IDBPDatabase<AggrDB>, tx: IDBPTransaction<AggrDB>) => {
    // CVD is no longer added to new charts by default (still in the library)
    const objectStore = tx.objectStore('indicators') as any
    const cvd = await objectStore.get('cvd')

    if (cvd && cvd.enabled) {
      await objectStore.put({ ...cvd, enabled: false })
    }
  },
  9: async (db: IDBPDatabase<AggrDB>, tx: IDBPTransaction<AggrDB>) => {
    // Volume is no longer added to new charts by default (still in the library)
    const objectStore = tx.objectStore('indicators') as any
    const volume = await objectStore.get('volume')

    if (volume && volume.enabled) {
      await objectStore.put({ ...volume, enabled: false })
    }
  },
  10: (db: IDBPDatabase<AggrDB>) => {
    // gifs (trades animations) removed
    if (db.objectStoreNames.contains('gifs' as any)) {
      ;(db as any).deleteObjectStore('gifs')
    }
  },
  11: async (db: IDBPDatabase<AggrDB>, tx: IDBPTransaction<AggrDB>) => {
    // custom sounds and threshold presets (colors, sounds): nothing uses them
    const database = db as any

    if (database.objectStoreNames.contains('sounds')) {
      database.deleteObjectStore('sounds')
    }

    const presets = tx.objectStore('presets')
    const names = (await presets.getAllKeys()) as string[]

    for (const name of names) {
      if (/^threshold:/.test(name)) {
        await presets.delete(name)
      }
    }
  },
  12: async (db: IDBPDatabase<AggrDB>, tx: IDBPTransaction<AggrDB>) => {
    // liquidations indicator of the library: shorts green, longs red
    const indicators = tx.objectStore('indicators')
    const liquidations = (await indicators.get('liquidations')) as any

    if (liquidations && liquidations.options) {
      recolorLiquidations(liquidations.options)
      await indicators.put(liquidations)
    }
  },
  13: async (db: IDBPDatabase<AggrDB>, tx: IDBPTransaction<AggrDB>) => {
    // exchanges renamed (OKEX -> OKX, HUOBI -> HTX, GATEIO -> GATE): indicators library
    // scripts / options, and products lists saved under the old ids
    const indicators = tx.objectStore('indicators') as any

    for (const indicator of await indicators.getAll()) {
      const renamed = renameExchangeIds(indicator)

      if (JSON.stringify(renamed) !== JSON.stringify(indicator)) {
        await indicators.put(renamed)
      }
    }

    const products = tx.objectStore('products') as any

    for (const exchangeId of ['OKEX', 'HUOBI', 'GATEIO']) {
      await products.delete(exchangeId)
    }
  },
  14: async (db: IDBPDatabase<AggrDB>, tx: IDBPTransaction<AggrDB>) => {
    // community library and publishing removed: drop what they saved on
    // the indicators (author, publish request link, library paths)
    const indicators = tx.objectStore('indicators') as any
    const keys = ['author', 'pr', 'imagePath', 'jsonPath', 'versions']

    for (const indicator of await indicators.getAll()) {
      if (keys.some(key => key in indicator)) {
        for (const key of keys) {
          delete indicator[key]
        }

        await indicators.put(indicator)
      }
    }
  }
}

export const workspaceUpgrades = {
  1: (workspace: Workspace) => {
    const layout = workspace.states.panes.layout

    workspace.states.panes.layouts = {
      lg: JSON.parse(JSON.stringify(layout))
    }

    delete workspace.states.panes.layout
  },
  2: (workspace: Workspace) => {
    if (!workspace.states.settings) {
      return
    }

    workspace.states.settings.audioFilters = {
      HighPassFilter: !!workspace.states.settings.audioFilter,
      LowPassFilter: false,
      Compressor: !!workspace.states.settings.audioCompressor,
      Delay: !!workspace.states.settings.audioDelay,
      PingPongDelay: !!workspace.states.settings.audioPingPong,
      Chorus: false
    }

    delete workspace.states.settings.audioFilter
    delete workspace.states.settings.audioCompressor
    delete workspace.states.settings.audioPingPong
    delete workspace.states.settings.audioDelay
  },
  3: (workspace: Workspace) => {
    // remove alternative layouts, keep only the one fitting current screen size
    const breakpointsWidth = { xl: 1400, lg: 1024, md: 768, sm: 480, xs: 0 }
    const breakpointsCols = { xl: 32, lg: 24, md: 16, sm: 12, xs: 8 }
    const layouts = workspace.states.panes.layouts
    const breakpoints = Object.keys(layouts).reduce((cols, breakpoint) => {
      cols[breakpoint] = breakpointsWidth[breakpoint]
      return cols
    }, {})

    // sort by layout size
    const keys = Object.keys(breakpoints).sort((a, b) => {
      return breakpointsCols[b] - breakpointsCols[a]
    })

    // ensure smallest is level 0 layout
    breakpoints[keys[keys.length - 1]] = 0

    const width = window.innerWidth

    let currentBreakpoint

    for (currentBreakpoint of keys) {
      if (width > breakpoints[currentBreakpoint]) {
        break
      }
    }

    const currentLayout = workspace.states.panes.layouts[currentBreakpoint]

    if (currentBreakpoint !== 'lg') {
      const cols = breakpointsCols[currentBreakpoint]
      const coeficient = breakpointsCols.lg / cols

      for (const pane of currentLayout) {
        pane.x = Math.floor(pane.x * coeficient)
        pane.y = Math.floor(pane.y * coeficient)
        pane.w = Math.floor(pane.w * coeficient)
        pane.h = Math.floor(pane.h * coeficient)
      }
    }

    workspace.states.panes.layout = currentLayout
    delete workspace.states.panes.layouts

    for (const paneId in workspace.states.panes.panes) {
      if (
        workspace.states.panes.panes[paneId].type !== 'chart' ||
        !workspace.states[paneId]
      ) {
        continue
      }

      let scaleMargins = {
        top: 0.1,
        bottom: 0.2
      }

      if (workspace.states[paneId].indicators) {
        const rightIndicatorId = Object.keys(
          workspace.states[paneId].indicators
        ).find(id => {
          return (
            workspace.states[paneId].indicators[id].options &&
            workspace.states[paneId].indicators[id].options.scaleMargins &&
            workspace.states[paneId].indicators[id].options.priceScaleId ===
              'right'
          )
        }) as string

        if (rightIndicatorId) {
          scaleMargins =
            workspace.states[paneId].indicators[rightIndicatorId].options
              .scaleMargins
        }
      }

      workspace.states[paneId].priceScales = {
        right: {
          mode: 0,
          scaleMargins
        }
      }
    }
  },
  4: (workspace: Workspace) => {
    for (const paneId in workspace.states.panes.panes) {
      if (
        workspace.states.panes.panes[paneId].type !== 'trades' ||
        !workspace.states[paneId]
      ) {
        continue
      }

      const state = workspace.states[paneId]

      let liquidationThreshold: any = {
        id: 'liquidation_threshold',
        amount: 10000,
        buyColor: 'rgba(236,64,122,0.5)',
        sellColor: 'rgba(255,152,0,0.5)',
        buyAudio:
          "var srqtR = Math.min(1, gain / 4)\nplay(329.63, srqtR, srqtR*2,0,,,'sine')\nplay(329.63, srqtR, srqtR*4,0.08,,,'sine')",
        sellAudio:
          "var srqtR = Math.min(1, gain / 6)\nplay(440, srqtR, srqtR*2,0,,,'sine')\nplay(440, srqtR, srqtR*4,0.08,,,'sine')"
      }

      if (
        workspace.states[paneId].liquidation &&
        workspace.states[paneId].liquidation.amount < 25000
      ) {
        liquidationThreshold = workspace.states[paneId].liquidation
        liquidationThreshold.id = 'liquidation_threshold'

        if (workspace.states[paneId].liquidation.gif) {
          liquidationThreshold.buyGif = workspace.states[paneId].liquidation.gif
          liquidationThreshold.sellGif =
            workspace.states[paneId].liquidation.gif
          delete (liquidationThreshold as any).gif
        }
      }

      state.liquidations = [
        liquidationThreshold,
        {
          id: 'liquidation_significant',
          amount: 25000,
          buyColor: 'rgba(236,64,122,0.6)',
          sellColor: 'rgba(255,152,0,0.7)',
          buyAudio:
            "var srqtR = Math.min(1, gain / 4)\nplay(329.63, srqtR, srqtR*4,0,,,'sine')\nplay(329.63, srqtR, srqtR*6,0.08,,,'sine')",
          sellAudio:
            "var srqtR = Math.min(1, gain / 6)\nplay(440, srqtR, srqtR*4,0,,,'sine')\nplay(440, srqtR, srqtR*6,0.08,,,'sine')"
        },
        {
          id: 'liquidation_huge',
          amount: 100000,
          buyGif: 'rekt',
          sellGif: 'rekt',
          buyColor: 'rgba(236,64,122,0.7)',
          sellColor: 'rgba(255,152,0,0.8)',
          buyAudio:
            "var srqtR = Math.min(1, gain / 4)\nplay(329.63, srqtR, srqtR*4,0,,,'sine')\nplay(329.63, srqtR, srqtR*8,0.08,,,'sine')",
          sellAudio:
            "var srqtR = Math.min(1, gain / 6)\nplay(440, srqtR, srqtR*4,0,,,'sine')\nplay(440, srqtR, srqtR*8,0.08,,,'sine')"
        },
        {
          id: 'liquidation_rare',
          amount: 1000000,
          buyGif: 'explosion',
          sellGif: 'explosion',
          buyColor: 'rgb(156,39,176)',
          sellColor: 'rgb(255,235,59)',
          buyAudio:
            "var srqtR = Math.min(1, gain / 10)\nplay(329.63, srqtR, 1,0,,,'sine')\nplay(329.63, srqtR, srqtR*10,0.08,,,'sine')",
          sellAudio:
            "var srqtR = Math.min(1, gain / 10)\nplay(440, srqtR, 1,0,,,'sine')\nplay(440, srqtR, srqtR*10,0.08,,,'sine')"
        }
      ]

      for (let i = 0; i < state.thresholds.length; i++) {
        if (!(state.thresholds[i] as any).gif) {
          continue
        }

        state.thresholds[i].buyGif = (state.thresholds[i] as any).gif
        state.thresholds[i].sellGif = (state.thresholds[i] as any).gif
        delete (state.thresholds[i] as any).gif
      }
    }
  },
  5: (workspace: Workspace) => {
    for (const paneId in workspace.states.panes.panes) {
      const pane = workspace.states.panes.panes[paneId]
      pane.zoom = Math.ceil(pane.zoom / 0.0625) * 0.0625
    }
  },
  6: (workspace: Workspace) => {
    for (const paneId in workspace.states.panes.panes) {
      const pane = workspace.states.panes.panes[paneId]

      if (!/^trades/.test(pane.type) || !workspace.states[paneId]) {
        continue
      }

      if (typeof workspace.states[paneId].showTradesPairs !== 'undefined') {
        workspace.states[paneId].showPairs =
          workspace.states[paneId].showTradesPairs
        delete workspace.states[paneId].showTradesPairs
      }

      if (typeof workspace.states[paneId].showPrice !== 'undefined') {
        workspace.states[paneId].showPrices = workspace.states[paneId].showPrice
        delete workspace.states[paneId].showPrice
      }

      if (
        typeof workspace.states[paneId].showPressureHistogram !== 'undefined'
      ) {
        workspace.states[paneId].showHistograms =
          workspace.states[paneId].showPressureHistogram
        delete workspace.states[paneId].showPressureHistogram
      }

      if (typeof workspace.states[paneId].tradeType !== 'undefined') {
        workspace.states[paneId].showTrades =
          workspace.states[paneId].tradeType === 'both' ||
          workspace.states[paneId].tradeType === 'trades'
        workspace.states[paneId].showLiquidations =
          workspace.states[paneId].tradeType === 'both' ||
          workspace.states[paneId].tradeType === 'liquidations'
        delete workspace.states[paneId].tradeType
      }
    }
  },
  7: (workspace: Workspace) => {
    if (
      workspace.states.settings &&
      workspace.states.settings.alertsColor === 'red'
    ) {
      workspace.states.settings.alertsColor = 'rgb(255, 0, 0)'
    }
  },
  8: (workspace: Workspace) => {
    // new chart defaults: 1m instead of 5s, no default CVD indicator
    for (const paneId in workspace.states.panes.panes) {
      const pane = workspace.states.panes.panes[paneId]
      const state = workspace.states[paneId]

      if (pane.type !== 'chart' || !state) {
        continue
      }

      if (+state.timeframe === 5) {
        state.timeframe = 60
      }

      if (!state.indicators) {
        continue
      }

      for (const id in state.indicators) {
        const indicator = state.indicators[id]

        if (id !== 'cvd' && indicator.libraryId !== 'cvd') {
          continue
        }

        delete state.indicators[id]

        if (Array.isArray(state.indicatorOrder)) {
          state.indicatorOrder = state.indicatorOrder.filter(
            indicatorId => indicatorId !== id
          )
        }

        const priceScaleId = indicator.options && indicator.options.priceScaleId

        if (
          priceScaleId &&
          state.priceScales &&
          !Object.values(state.indicators).some(
            (other: any) =>
              other.options && other.options.priceScaleId === priceScaleId
          )
        ) {
          delete state.priceScales[priceScaleId]
        }
      }
    }
  },
  9: (workspace: Workspace) => {
    // new default layout (BTC + ETH charts, SPOT / FUTURES / REKTS on all
    // exchanges): drop saved panes so they are rebuilt from defaultPanes.json
    const panes = workspace.states.panes ? workspace.states.panes.panes : null

    for (const paneId in panes || {}) {
      delete workspace.states[paneId]
    }

    delete workspace.states.panes

    // and enable every exchange
    const exchanges = workspace.states.exchanges

    for (const exchangeId in exchanges || {}) {
      const exchange = exchanges[exchangeId]

      if (
        exchangeId[0] !== '_' &&
        exchange &&
        typeof exchange === 'object' &&
        !Array.isArray(exchange)
      ) {
        exchange.disabled = false
      }
    }
  },
  10: (workspace: Workspace) => {
    // trades lists show clock time (10:04) instead of "5s ago",
    // and the thresholds multiplier slider is gone
    const panes = workspace.states.panes ? workspace.states.panes.panes : {}

    for (const paneId in panes) {
      const state = workspace.states[paneId]

      if (panes[paneId].type !== 'trades' || !state) {
        continue
      }

      state.showTimeAgo = false
      delete state.thresholdsMultipler
    }
  },
  11: (workspace: Workspace) => {
    // chart options removed from the app: drop their saved values
    const removedChartOptions = [
      'showLegend',
      'showVerticalGridlines',
      'verticalGridlinesColor',
      'showHorizontalGridlines',
      'horizontalGridlinesColor',
      'showWatermark',
      'watermarkColor',
      'showBorder',
      'borderColor',
      'showLeftScale',
      'showRightScale',
      'showTimeScale',
      'fillGapsWithEmpty'
    ]
    const panes = workspace.states.panes ? workspace.states.panes.panes : {}

    for (const paneId in panes) {
      const state = workspace.states[paneId]

      if (panes[paneId].type !== 'chart' || !state) {
        continue
      }

      for (const key of removedChartOptions) {
        delete state[key]
      }
    }

    if (workspace.states.settings) {
      delete workspace.states.settings.normalizeWatermarks
    }
  },
  12: (workspace: Workspace) => {
    // chart text color option removed (charts use the theme text color)
    const panes = workspace.states.panes ? workspace.states.panes.panes : {}

    for (const paneId in panes) {
      if (panes[paneId].type === 'chart' && workspace.states[paneId]) {
        delete workspace.states[paneId].textColor
      }
    }
  },
  13: (workspace: Workspace) => {
    // trade lists: 10 lines by default, clock time only, no threshold multipliers
    const panes = workspace.states.panes ? workspace.states.panes.panes : {}

    for (const paneId in panes) {
      const state = workspace.states[paneId]

      if (!/^trades/.test(panes[paneId].type) || !state) {
        continue
      }

      state.maxRows = 10
      delete state.showTimeAgo
      delete state.multipliers
    }
  },
  14: (workspace: Workspace) => {
    // chart refresh rate, countdown and flip moved to the main settings (one
    // value for every chart): keep the first chart's values. Weighted average
    // price is always used in trade lists.
    const panes = workspace.states.panes ? workspace.states.panes.panes : {}
    let copied = false

    for (const paneId in panes) {
      const state = workspace.states[paneId]

      if (!state) {
        continue
      }

      if (panes[paneId].type === 'chart') {
        if (!copied) {
          // settings are only stored once changed: merge into a partial state
          const settings =
            workspace.states.settings || (workspace.states.settings = {})

          if (typeof state.refreshRate === 'number') {
            settings.chartRefreshRate = state.refreshRate
          }
          if (typeof state.showCountdown === 'boolean') {
            settings.showCountdown = state.showCountdown
          }
          if (typeof state.flipped === 'boolean') {
            settings.flipCharts = state.flipped
          }
          copied = true
        }

        delete state.refreshRate
        delete state.showCountdown
        delete state.flipped
      } else if (/^trades/.test(panes[paneId].type)) {
        delete state.showAvgPrice
      }
    }
  },
  15: (workspace: Workspace) => {
    // futures (dated contracts) search filter removed
    const settings = workspace.states.settings

    if (settings && settings.searchTypes) {
      delete settings.searchTypes.futures
    }
  },
  16: (workspace: Workspace) => {
    // search history (recents) and the historical data filter removed: search
    // always lists markets with historical data
    const settings = workspace.states.settings

    if (!settings) {
      return
    }

    delete settings.previousSearchSelections

    if (settings.searchTypes) {
      delete settings.searchTypes.recent
      delete settings.searchTypes.recentSearches
      delete settings.searchTypes.historical
    }
  },
  17: (workspace: Workspace) => {
    // only USD, USDT and USDC quoted markets are used, and charts zoom from 1x
    // to 10x starting at 3x (barSpacing null = default zoom)
    const settings = workspace.states.settings

    if (settings && settings.searchQuotes) {
      for (const quote in settings.searchQuotes) {
        if (QUOTE_CURRENCIES.indexOf(quote) === -1) {
          delete settings.searchQuotes[quote]
        }
      }
    }

    const panes = workspace.states.panes ? workspace.states.panes.panes : {}

    for (const paneId in panes) {
      const pane = panes[paneId]

      if (Array.isArray(pane.markets)) {
        const markets = pane.markets.filter(market => {
          const [exchange, pair] = parseMarket(market)
          const product = getMarketProduct(exchange, pair)

          return (
            !product || exchange === 'AGGR' || isAllowedQuote(product.quote)
          )
        })

        // never leave a pane without markets
        if (markets.length) {
          pane.markets = markets
        }
      }

      if (pane.type === 'chart' && workspace.states[paneId]) {
        workspace.states[paneId].barSpacing = null
      }
    }
  },
  18: (workspace: Workspace) => {
    // AGGR (sentiment feed) exchange removed
    const panes = workspace.states.panes ? workspace.states.panes.panes : {}

    for (const paneId in panes) {
      if (Array.isArray(panes[paneId].markets)) {
        panes[paneId].markets = panes[paneId].markets.filter(
          market => !/^AGGR:/.test(market)
        )
      }
    }
  },
  19: (workspace: Workspace) => {
    // exchanges can't be disabled globally anymore (markets are picked per pane)
    const exchanges = workspace.states.exchanges

    if (exchanges) {
      for (const id in exchanges) {
        if (exchanges[id] && typeof exchanges[id] === 'object') {
          delete exchanges[id].disabled
        }
      }
    }
  },
  20: (workspace: Workspace) => {
    // thresholds are always edited as a table
    if (workspace.states.settings) {
      delete workspace.states.settings.showThresholdsAsTable
    }
  },
  21: (workspace: Workspace) => {
    // trades panes audio "transpose" (pitch) removed
    for (const paneId in workspace.states) {
      const state = workspace.states[paneId]

      if (state && typeof state === 'object' && 'audioPitch' in state) {
        delete state.audioPitch
      }
    }
  },
  22: (workspace: Workspace) => {
    // market search removed (markets are picked in each pane's Sources tab)
    // and charts can't hide markets anymore (unhide them all)
    const settings = workspace.states.settings

    if (settings) {
      delete settings.searchTypes
      delete settings.searchQuotes
      delete settings.searchExchanges
    }

    for (const paneId in workspace.states) {
      const state = workspace.states[paneId]

      if (state && typeof state === 'object' && 'hiddenMarkets' in state) {
        delete state.hiddenMarkets
      }
    }
  },
  // 23, 24: trades panes thresholds (trades panes removed, see 47)
  23: () => {
    // nothing to do
  },
  24: () => {
    // nothing to do
  },
  25: (workspace: Workspace) => {
    // alerts are always shown on charts, alert labels is one setting for every
    // chart (main settings): keep the first chart's choice
    const panes = workspace.states.panes ? workspace.states.panes.panes : {}
    let copied = false

    for (const paneId in panes) {
      const state = workspace.states[paneId]

      if (panes[paneId].type !== 'chart' || !state) {
        continue
      }

      if (!copied && typeof state.showAlertsLabel === 'boolean') {
        const settings =
          workspace.states.settings || (workspace.states.settings = {})

        settings.showAlertsLabel = state.showAlertsLabel
        copied = true
      }

      delete state.showAlerts
      delete state.showAlertsLabel
    }
  },
  26: (workspace: Workspace) => {
    // per pane volume removed (one volume in settings): a pane at 0% is muted
    for (const paneId in workspace.states) {
      const state = workspace.states[paneId]

      if (!state || typeof state !== 'object' || !('audioVolume' in state)) {
        continue
      }

      if (paneId === 'settings') {
        continue
      }

      if (state.audioVolume === 0) {
        state.muted = true
      }

      delete state.audioVolume
    }
  },
  27: (workspace: Workspace) => {
    // new alert line defaults: gray (chart text color), dashed, width 1
    // (only replaces the old defaults, customized values are kept)
    const settings = workspace.states.settings

    if (!settings) {
      return
    }

    if (settings.alertsColor === 'rgb(0,255,0)') {
      settings.alertsColor = 'rgb(195,196,199)'
    }

    if (settings.alertsLineStyle === 1) {
      settings.alertsLineStyle = 2
    }
  },
  28: (workspace: Workspace) => {
    // car screens use the phone layout (BTC chart + FUTURES): on a car screen,
    // drop the saved panes so they are rebuilt with that layout. Other devices
    // keep their panes
    const isCarScreen =
      IS_CAR_BROWSER || (window.innerWidth >= 768 && window.innerHeight < 500)

    if (!isCarScreen) {
      return
    }

    const panes = workspace.states.panes ? workspace.states.panes.panes : null

    for (const paneId in panes || {}) {
      delete workspace.states[paneId]
    }

    delete workspace.states.panes
  },
  29: () => {
    // per threshold green / red colors: superseded by 35 (one color per pane)
  },
  30: (workspace: Workspace) => {
    // the site has chart and trades ("trades-lite") panes only: legacy trades
    // panes become trades-lite, watchlist / website / stats / counters /
    // alerts panes are removed, gifs and logos options are gone
    const removedTypes = ['prices', 'website', 'stats', 'counters', 'alerts']
    const panesState = workspace.states.panes

    if (!panesState || !panesState.panes) {
      return
    }

    for (const paneId in panesState.panes) {
      const pane = panesState.panes[paneId]

      if (removedTypes.indexOf(pane.type) !== -1) {
        delete panesState.panes[paneId]
        delete workspace.states[paneId]
        continue
      }

      if (pane.type === 'trades') {
        pane.type = 'trades-lite'
      }

      const state = workspace.states[paneId]

      if (pane.type === 'trades-lite' && state) {
        delete state.showLogos

        for (const key of ['thresholds', 'liquidations']) {
          if (Array.isArray(state[key])) {
            for (const threshold of state[key]) {
              delete threshold.buyGif
              delete threshold.sellGif
            }
          }
        }
      }
    }

    if (Array.isArray(panesState.layout)) {
      panesState.layout = panesState.layout
        .filter(item => panesState.panes[item.i])
        .map(item => ({ ...item, type: panesState.panes[item.i].type }))
    }
  },
  31: (workspace: Workspace) => {
    // trades panes histogram (buy / sell volume bar) removed
    for (const paneId in workspace.states) {
      const state = workspace.states[paneId]

      if (state && typeof state === 'object' && 'showHistograms' in state) {
        delete state.showHistograms
      }
    }
  },
  32: (workspace: Workspace) => {
    // simpler settings: UI animations always on, charts in local time, app
    // text / buy / sell colors back to defaults, no audio effects
    const settings =
      workspace.states.settings || (workspace.states.settings = {})

    settings.disableAnimations = false
    settings.timezoneOffset = new Date().getTimezoneOffset() * 60000 * -1

    delete settings.textColor
    delete settings.buyColor
    delete settings.sellColor
    delete settings.audioFilters
  },
  33: (workspace: Workspace) => {
    // price alerts are always on with a fixed look (gray dashed line, 1px),
    // ALT+click to place one on a chart, default sound
    const settings =
      workspace.states.settings || (workspace.states.settings = {})

    delete settings.alerts
    delete settings.alertsColor
    delete settings.alertsLineStyle
    delete settings.alertsLineWidth
    delete settings.alertsClick
    delete settings.alertSound
  },
  34: (workspace: Workspace) => {
    // "bigger trades get taller rows" is off by default on phones / car screens
    const settings =
      workspace.states.settings || (workspace.states.settings = {})

    settings.tradeRowsBySize = isDesktopDevice()
  },
  // 35, 36: trades panes colors (trades panes removed, see 47)
  35: () => {
    // nothing to do
  },
  36: () => {
    // nothing to do
  },
  37: (workspace: Workspace) => {
    // BITMEX, DYDX, WHITEBIT and HITBTC are not supported anymore
    const removed = /^(BITMEX|DYDX|WHITEBIT|HITBTC):/
    const panes = workspace.states.panes ? workspace.states.panes.panes : {}

    for (const paneId in panes) {
      if (Array.isArray(panes[paneId].markets)) {
        panes[paneId].markets = panes[paneId].markets.filter(
          market => !removed.test(market)
        )
      }
    }
  },
  38: (workspace: Workspace) => {
    // "bigger trades get taller rows" removed: every trade row the same height
    if (workspace.states.settings) {
      delete workspace.states.settings.tradeRowsBySize
    }
  },
  39: (workspace: Workspace) => {
    // screen resolution label removed (shown in Settings > Status instead)
    if (workspace.states.settings) {
      delete workspace.states.settings.showResolution
    }
  },
  40: (workspace: Workspace) => {
    // smaller saves: no markets listeners cache, threshold sounds (fixed now),
    // hidden thresholds lists or chart runtime values
    for (const id in workspace.states) {
      workspace.states[id] = cleanPersistedState(workspace.states[id])
    }
  },
  41: (workspace: Workspace) => {
    // timeframes: the standard list (ticks 1 / 10 / 100 / 1000, seconds,
    // minutes, hours, days, weeks)
    const settings = workspace.states.settings

    if (!settings) {
      return
    }

    settings.timeframes = JSON.parse(JSON.stringify(defaultSettings.timeframes))

    // timeframe groups open by default: minutes, hours, days
    settings.sections = (settings.sections || [])
      .filter(section => !/^timeframe-/.test(section))
      .concat(['timeframe-Minutes', 'timeframe-Hours', 'timeframe-Days'])

    if (settings.favoriteTimeframes) {
      for (const value in settings.favoriteTimeframes) {
        if (!settings.timeframes.find(timeframe => timeframe.value === value)) {
          delete settings.favoriteTimeframes[value]
        }
      }
    }
  },
  42: (workspace: Workspace) => {
    // liquidations on the charts: shorts green, longs red (were pink/orange)
    for (const id in workspace.states) {
      const indicators = workspace.states[id] && workspace.states[id].indicators

      if (!indicators) {
        continue
      }

      for (const indicatorId in indicators) {
        const indicator = indicators[indicatorId]

        if (
          indicator.libraryId === 'liquidations' ||
          indicatorId === 'liquidations'
        ) {
          recolorLiquidations(indicator.options || {})
        }
      }
    }
  },
  43: (workspace: Workspace) => {
    // BTC / TUSD (ex: HUOBI:btctusd) was read as BTCT / USD and auto-added:
    // TUSD isn't a quote currency the site uses
    const panes = workspace.states.panes ? workspace.states.panes.panes : {}

    for (const paneId in panes) {
      if (Array.isArray(panes[paneId].markets)) {
        panes[paneId].markets = panes[paneId].markets.filter(
          market => !/:[a-z]{3,}(tusd|fdusd)$/i.test(market)
        )
      }
    }
  },
  44: (workspace: Workspace) => {
    // slippage removed (it was calculated but never shown)
    if (workspace.states.settings) {
      delete workspace.states.settings.calculateSlippage
    }
  },
  45: (workspace: Workspace) => {
    // sizes are always in $ (the base currency option mixed units)
    if (workspace.states.settings) {
      delete workspace.states.settings.preferQuoteCurrencySize
    }
  },
  46: (workspace: Workspace) => {
    // exchanges renamed: OKEX -> OKX, HUOBI -> HTX, GATEIO -> GATE (markets of every pane,
    // markets listeners, exchanges settings, indicators scripts...)
    workspace.states = renameExchangeIds(workspace.states)
  },
  47: (workspace: Workspace) => {
    // charts only: the trades panes are gone, their trades show up in the
    // charts' stream (hover / tap it for the history) and the charts take
    // their space
    const panesState = workspace.states.panes
    const charts: string[] = []
    let showPairs = false

    if (panesState && panesState.panes) {
      for (const paneId in panesState.panes) {
        const pane = panesState.panes[paneId]

        if (pane.type === 'chart') {
          charts.push(paneId)
          continue
        }

        // "Show pairs" of a trades pane: on the charts' stream
        const state = workspace.states[paneId] || pane.settings

        if (state && state.showPairs) {
          showPairs = true
        }

        delete panesState.panes[paneId]
        delete workspace.states[paneId]
      }

      // only trades panes: the default BTC chart
      if (!charts.length) {
        panesState.panes.chart = JSON.parse(
          JSON.stringify(defaultPanes.panes.chart)
        )
        charts.push('chart')
      }

      if (Array.isArray(panesState.syncedWithParentFrame)) {
        panesState.syncedWithParentFrame =
          panesState.syncedWithParentFrame.filter(id => panesState.panes[id])
      }

      // an empty layout is made again when the workspace opens
      if (Array.isArray(panesState.layout)) {
        panesState.layout = growIntoFreeSpace(
          panesState.layout.filter(item => panesState.panes[item.i])
        )

        if (panesState.layout.length !== charts.length) {
          panesState.layout = []
        }
      }
    }

    for (const paneId of charts) {
      const state = workspace.states[paneId]

      if (!state) {
        if (showPairs) {
          workspace.states[paneId] = { streamShowPairs: true }
        }

        continue
      }

      // stream: "Trades" become "Futures" (first default amounts: the new
      // ones), new "Spot" list, always on
      if (
        Array.isArray(state.streamThresholds) &&
        !isFirstStreamDefault(
          state.streamThresholds,
          [100000, 250000, 500000, 1000000]
        )
      ) {
        state.streamFutures = state.streamThresholds
      }

      if (
        isFirstStreamDefault(
          state.streamLiquidations,
          [10000, 25000, 50000, 100000]
        )
      ) {
        delete state.streamLiquidations
      }

      if (state.streamShowTrades === false) {
        state.streamShowFutures = false
      }

      // sound minimum: one for spot, one for futures
      if (typeof state.audioMinTrade === 'number') {
        state.audioMinSpot = state.audioMinTrade
        state.audioMinFutures = state.audioMinTrade
      }

      // the first default duration (4s) became 10s
      if (state.streamVersion !== 2 && state.streamDuration === 4) {
        state.streamDuration = 10
      }

      if (showPairs) {
        state.streamShowPairs = true
      }

      delete state.streamEnabled
      delete state.streamShowTrades
      delete state.streamThresholds
      delete state.streamVersion
      delete state.streamMuted
      delete state.audioMinTrade
    }

    // settings removed: background color (the default one), floating
    // headers (always shown), pause trades on hover (no trades panes),
    // candle countdown (always shown); the timeframes list is the app's own
    const settings = workspace.states.settings

    if (settings) {
      for (const key of [
        'backgroundColor',
        'theme',
        'autoHideHeaders',
        'autoHideNames',
        'pauseTradesOnHover',
        'showCountdown',
        'timeframes',
        'settings'
      ]) {
        delete settings[key]
      }
    }
  },
  48: (workspace: Workspace) => {
    // new defaults: charts refresh every 200ms (was 1s), fills within 10ms
    // are one trade (was 1ms); values changed by hand stay
    const settings = workspace.states.settings

    if (settings) {
      if (settings.chartRefreshRate === 1000) {
        settings.chartRefreshRate = 200
      }

      if (settings.aggregationLength === 1) {
        settings.aggregationLength = 10
      }
    }
  },
  49: (workspace: Workspace) => {
    // every chart (BTC, ETH, new ones): sound for spot trades from 100K
    // (was 1M, like futures)
    const panes = workspace.states.panes && workspace.states.panes.panes

    for (const paneId in panes || {}) {
      const state = workspace.states[paneId]

      if (state && state.audioMinSpot === 1000000) {
        state.audioMinSpot = 100000
      }
    }
  },
  50: (workspace: Workspace) => {
    // charts refresh from 100ms to 1s (was 0 to 10s)
    const settings = workspace.states.settings

    if (settings && typeof settings.chartRefreshRate === 'number') {
      settings.chartRefreshRate = Math.min(
        1000,
        Math.max(100, settings.chartRefreshRate)
      )
    }
  },
  51: (workspace: Workspace) => {
    // trades aggregation from none to 100ms (RAW and 1s removed)
    const settings = workspace.states.settings

    if (settings && typeof settings.aggregationLength === 'number') {
      settings.aggregationLength = Math.min(
        100,
        Math.max(0, settings.aggregationLength)
      )
    }
  },
  52: (workspace: Workspace) => {
    // volume and liquidations on the same / overlapping spot: liquidations
    // keep the upper half, volume goes below on its own scale (each one
    // draggable on its own)
    const panes = workspace.states.panes && workspace.states.panes.panes

    for (const paneId in panes || {}) {
      const state = workspace.states[paneId]

      if (!state || !state.indicators || !state.priceScales) {
        continue
      }

      const indicators = Object.keys(state.indicators).map(
        id => state.indicators[id]
      )
      const volume = indicators.find(
        indicator =>
          indicator && indicator.libraryId === 'volume' && indicator.options
      )
      const liquidations = indicators.find(
        indicator =>
          indicator &&
          indicator.libraryId === 'liquidations' &&
          indicator.options
      )

      if (!volume || !liquidations) {
        continue
      }

      const getMargins = indicator => {
        const priceScale = state.priceScales[indicator.options.priceScaleId]

        return (
          (priceScale && priceScale.scaleMargins) ||
          indicator.options.scaleMargins
        )
      }

      const liquidationsMargins = getMargins(liquidations)
      const volumeMargins = getMargins(volume)
      const shared =
        volume.options.priceScaleId === liquidations.options.priceScaleId

      if (
        !liquidationsMargins ||
        !volumeMargins ||
        (!shared && !overlaps(liquidationsMargins, volumeMargins))
      ) {
        continue
      }

      const top = Math.min(liquidationsMargins.top, volumeMargins.top)
      const bottom = Math.min(liquidationsMargins.bottom, volumeMargins.bottom)
      const middle = Math.round(((top + 1 - bottom) / 2) * 100) / 100

      let volumeScaleId = volume.options.priceScaleId

      if (
        shared ||
        indicators.some(
          indicator =>
            indicator !== volume &&
            indicator &&
            indicator.options &&
            indicator.options.priceScaleId === volumeScaleId
        )
      ) {
        volumeScaleId = volume.id
      }

      const split = {
        [liquidations.options.priceScaleId]: {
          top,
          bottom: Math.round((1 - middle) * 100) / 100
        },
        [volumeScaleId]: { top: middle, bottom }
      }

      volume.options.priceScaleId = volumeScaleId

      for (const scaleId in split) {
        state.priceScales[scaleId] = {
          ...(state.priceScales[scaleId] || {}),
          scaleMargins: split[scaleId]
        }

        for (const indicator of indicators) {
          if (
            indicator &&
            indicator.options &&
            indicator.options.priceScaleId === scaleId
          ) {
            indicator.options.scaleMargins = split[scaleId]
          }
        }
      }
    }
  },
  53: (workspace: Workspace) => {
    // bubbles: on by default, new default amounts for futures and
    // liquidations (the lists still on the first ones get the new ones)
    const panes = workspace.states.panes && workspace.states.panes.panes

    for (const paneId in panes || {}) {
      const state = workspace.states[paneId]

      if (!state || panes[paneId].type !== 'chart') {
        continue
      }

      state.bubbles = true

      if (
        isFirstStreamDefault(state.bubbleFutures, [2500000, 5000000, 10000000])
      ) {
        delete state.bubbleFutures
      }

      if (
        isFirstStreamDefault(
          state.bubbleLiquidations,
          [100000, 500000, 1000000]
        )
      ) {
        delete state.bubbleLiquidations
      }
    }
  },
  54: (workspace: Workspace) => {
    // the Flip (upside down price scale) setting was removed
    if (workspace.states.settings) {
      delete workspace.states.settings.flipCharts
    }
  }
}

// a stream list still on the first default amounts
function isFirstStreamDefault(list: any, amounts: number[]) {
  return (
    Array.isArray(list) &&
    list.length === amounts.length &&
    list.every(
      (threshold, index) =>
        threshold && threshold.amount === amounts[index] && !threshold.max
    )
  )
}

const RENAMED_EXCHANGES = { OKEX: 'OKX', HUOBI: 'HTX', GATEIO: 'GATE' }
const RENAMED_EXCHANGE_REGEX = /\b(OKEX|HUOBI|GATEIO)(?=:|$)/g

function renameExchangeId(text: string) {
  return text.replace(
    RENAMED_EXCHANGE_REGEX,
    (match: string) => RENAMED_EXCHANGES[match]
  )
}

/**
 * OKEX -> OKX, HUOBI -> HTX and GATEIO -> GATE in every key and string of a saved state:
 * exchange ids ("OKEX"), markets ("OKEX:BTC-USDT-SWAP") and scripts
 * mentioning markets
 */
function renameExchangeIds(value: any) {
  if (typeof value === 'string') {
    return renameExchangeId(value)
  }

  if (Array.isArray(value)) {
    return value.map(renameExchangeIds)
  }

  if (value && typeof value === 'object') {
    const output = {}

    for (const key in value) {
      output[renameExchangeId(key)] = renameExchangeIds(value[key])
    }

    return output
  }

  return value
}

// liquidations: shorts liquidated (forced buys, up) green, longs liquidated
// (forced sells, down) red; custom colors are kept
function recolorLiquidations(options: any) {
  if (options.upColor === 'rgb(255,76,243)') {
    options.upColor = 'rgb(59,202,109)'
  }

  if (options.downColor === 'rgb(255,183,77)') {
    options.downColor = 'rgb(239,67,82)'
  }
}
