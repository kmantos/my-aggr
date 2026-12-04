import aggregatorService from '@/services/aggregatorService'
import workspacesService from '@/services/workspacesService'
import { slugify, uniqueName } from '@/utils/helpers'
import { registerModule } from '@/utils/store'
import Vue from 'vue'
import { MutationTree, ActionTree, GetterTree, Module } from 'vuex'
import { ModulesState } from '.'
import panesSettings from './panesSettings'
import defaultPanes from './defaultPanes.json'
import { ListenedProduct } from './app'
import {
  getMarketProduct,
  isExcludedMarket,
  parseMarket,
  resolveAutoMarkets
} from '../services/productsService'
import {
  GridItem,
  GridSpace,
  findLargestAvailableSpace,
  findOrCreateSpace,
  growIntoFreeSpace,
  initializeGrid
} from '@/utils/grid'
import { GRID_COLS, IS_CAR_BROWSER, getMaxCharts } from '@/utils/constants'

// the site only has charts (their trades stream replaced the trades panes)
export enum PaneType {
  chart = 'chart'
}

export type MarketsListeners = { [market: string]: ListenedProduct }

export interface Pane {
  type: string
  id: string
  name: string
  zoom?: number
  markets?: string[]
  settings?: any
  // default panes: replace markets with every matching market from all
  // enabled exchanges, once, after first boot (see resolveAutoMarkets)
  autoMarkets?: { pairs: string[]; types: string[] }
}

export interface PanesState {
  locked?: boolean
  layout: GridItem[]
  panes: { [paneId: string]: Pane }
  marketsListeners: MarketsListeners
  syncedWithParentFrame: string[]
}

// 24 columns x 24 rows: BTC chart, ETH chart under it (phones and car
// screens too)
const defaultLayout: GridItem[] = [
  { i: 'chart', type: 'chart', x: 0, y: 0, w: GRID_COLS, h: 16 },
  { i: 'chart-eth', type: 'chart', x: 0, y: 16, w: GRID_COLS, h: 8 }
]

const state: PanesState = JSON.parse(JSON.stringify(defaultPanes))

const getters = {
  getName: state => (id: string) => {
    const name = state.panes[id].name
    const market = state.marketsListeners[state.panes[id].markets[0]]

    if (name) {
      return name.trim()
    } else if (market) {
      return market.local
    } else {
      return state.panes[id].type
    }
  },
  getFocusedPaneId: (state, getters, rootState) => (type: string) => {
    if (
      rootState.app.focusedPaneId &&
      state.panes[rootState.app.focusedPaneId].type === type
    ) {
      return rootState.app.focusedPaneId
    } else {
      for (const id in state.panes.panes) {
        if (state.panes.panes[id].type === type) {
          return id
        }
      }
    }

    return null
  }
} as GetterTree<PanesState, ModulesState>

const actions = {
  async boot({ state, dispatch }) {
    if (!state.layout.length && Object.keys(state.panes).length) {
      dispatch('setupLayout')
    }

    // the grid is exactly as tall as the screen (GRID_COLS rows): a pane
    // going past its bottom (dragged or resized below the screen) had its
    // bottom cut off, time axis included, until it was maximized
    for (const item of state.layout) {
      item.h = Math.min(item.h, GRID_COLS)

      if (item.y + item.h > GRID_COLS) {
        if (item.y < GRID_COLS) {
          item.h = GRID_COLS - item.y
        } else {
          item.y = GRID_COLS - item.h
        }
      }
    }

    // markets with wrong prices (ex: Coinbase -INTX perps) leave every pane
    for (const id in state.panes) {
      const markets = state.panes[id].markets || []

      if (markets.some(isExcludedMarket)) {
        state.panes[id].markets = markets.filter(
          market => !isExcludedMarket(market)
        )
      }
    }

    for (const market in state.marketsListeners) {
      if (isExcludedMarket(market)) {
        delete state.marketsListeners[market]
        continue
      }

      if (typeof state.marketsListeners[market] === 'number') {
        delete state.marketsListeners[market]
      } else {
        state.marketsListeners[market].listeners = 0
      }
    }
  },
  async addPane(
    { commit, dispatch, state },
    options: Pane & {
      settings?: any
      originalGridItem?: any
    }
  ) {
    if (!panesSettings[options.type] && options.name.indexOf(':') === -1) {
      this.dispatch('app/showNotice', {
        title: 'Unrecognized chart type "' + options.type + '"',
        type: 'error'
      })
      return
    }

    const maxCharts = getMaxCharts()

    if (Object.keys(state.panes).length >= maxCharts) {
      this.dispatch('app/showNotice', {
        id: 'max-charts',
        title:
          maxCharts + ' charts at most' + (maxCharts === 2 ? ' on phones' : ''),
        type: 'info'
      })
      return
    }

    const name = options.name || ''
    const id = uniqueName(
      slugify(name || options.type),
      Object.keys(state.panes)
    )

    const pane: Pane = {
      id,
      name,
      type: options.type,
      zoom: options.zoom,
      settings: options.settings,
      markets: options.markets
    }

    // + Chart: the default BTC sources (expanded to the BTC markets of all
    // the enabled exchanges once added, see resolveAutoMarkets)
    if (!pane.markets) {
      const defaultChart: Pane = JSON.parse(
        JSON.stringify(defaultPanes.panes.chart)
      )

      pane.markets = defaultChart.markets
      pane.autoMarkets = defaultChart.autoMarkets
    }

    const item = { pane, space: null }

    try {
      item.space = await findOrCreateSpace(
        state.layout,
        options.originalGridItem
      )
    } catch (error) {
      this.dispatch('app/showNotice', {
        id: 'max-charts',
        title: 'No space left for another chart',
        type: 'info'
      })
      return
    }

    await registerModule(id, {}, true, pane)

    commit('ADD_PANE', pane)
    commit('ADD_GRID_ITEM', item)

    dispatch('refreshMarketsListeners')

    if (pane.autoMarkets) {
      resolveAutoMarkets().catch(error => {
        console.error(`[panes/${id}] could not resolve default markets`, error)
      })
    }
  },
  async removePane({ commit, state, dispatch, rootState }, id: string) {
    const item = state.panes[id]

    if (!item) {
      return
    }

    dispatch('removePaneGridItems', id)
    commit('REMOVE_PANE', id)
    dispatch('refreshMarketsListeners')

    if (state.syncedWithParentFrame.indexOf(id) !== -1) {
      commit('TOGGLE_SYNC_WITH_PARENT_FRAME', id)
    }

    if (rootState.app.focusedPaneId === id) {
      this.commit('app/SET_FOCUSED_PANE', null)
    }

    await workspacesService.removeState(id)

    setTimeout(() => {
      this.unregisterModule(id)

      localStorage.removeItem(id)
    })
  },
  removePaneGridItems({ commit, state }, id: string) {
    const item = state.layout.find(item => item.i === id)

    if (item) {
      const index = state.layout.indexOf(item)
      commit('REMOVE_GRID_ITEM', index)
    }
  },
  async refreshMarketsListeners(
    { rootState, commit, state },
    { markets, id } = {}
  ) {
    // cache original listeners (market: n listeners)
    const originalListeners: { [marketKey: string]: number } = Object.keys(
      state.marketsListeners
    ).reduce((listenersByMarkets, marketKey) => {
      listenersByMarkets[marketKey] =
        state.marketsListeners[marketKey].listeners

      return listenersByMarkets
    }, {})

    // new listeners stored here
    const marketsListeners: MarketsListeners = {}

    for (const paneId in state.panes) {
      let paneMarkets = state.panes[paneId].markets
      if (markets && (!id || paneId === id)) {
        paneMarkets = markets
      }

      for (const marketKey of paneMarkets) {
        if (typeof marketsListeners[marketKey] === 'undefined') {
          if (state.marketsListeners[marketKey]) {
            marketsListeners[marketKey] = state.marketsListeners[marketKey]
            marketsListeners[marketKey].listeners = 0
          } else {
            const [exchange, pair] = parseMarket(marketKey)

            marketsListeners[marketKey] = getMarketProduct(exchange, pair, true)

            marketsListeners[marketKey].listeners = 0
          }
        }

        if (!rootState.exchanges[marketsListeners[marketKey].exchange]) {
          continue
        }

        if (typeof marketsListeners[marketKey] !== 'undefined') {
          marketsListeners[marketKey].listeners++
        }
      }
    }

    const allUniqueMarkets = Object.keys(marketsListeners)
      .concat(Object.keys(state.marketsListeners))
      .filter((v, i, a) => a.indexOf(v) === i)

    const toConnect = []
    const toDisconnect = []

    for (const market of allUniqueMarkets) {
      const previousListeners = originalListeners[market]
      const currentListeners =
        marketsListeners[market] && marketsListeners[market].listeners

      if (!previousListeners && currentListeners) {
        toConnect.push(market)
      } else if (previousListeners && !currentListeners) {
        toDisconnect.push(market)

        if (state.marketsListeners[market]) {
          // dlete market from store
          delete state.marketsListeners[market]
        }
      }
    }

    aggregatorService.connect(toConnect)
    aggregatorService.disconnect(toDisconnect)

    commit('SET_MARKETS_LISTENERS', marketsListeners)

    if (markets) {
      for (const paneId in state.panes) {
        if (!id || paneId === id) {
          commit('SET_PANE_MARKETS', { id: paneId, markets })
        }
      }
    }
  },
  setMarketsForPane(
    { dispatch },
    { id, markets }: { id: string; markets: string[] }
  ) {
    markets = markets.filter(market => !isExcludedMarket(market))

    return dispatch('refreshMarketsListeners', { id, markets })
  },
  setZoom({ commit, dispatch }, { id, zoom }: { id: string; zoom: number }) {
    commit('SET_PANE_ZOOM', { id, zoom })

    dispatch('refreshZoom', { id })
  },
  refreshZoom({ state }, { id, zoom }: { id: string; zoom?: number }) {
    zoom =
      typeof zoom === 'number'
        ? zoom
        : state.panes[id].zoom
          ? Math.max(0.1, state.panes[id].zoom)
          : 1
    const el = document.getElementById(id) as HTMLElement

    if (el) {
      const parent = el.parentElement

      parent.style.fontSize = zoom ? zoom + 'rem' : ''
      el.classList.remove('-large', '-extra-large', '-small', '-extra-small')

      if (zoom > 1) {
        el.classList.add('-large')
        if (zoom >= 2) {
          el.classList.add('-extra-large')
        }
      } else if (zoom < 1) {
        el.classList.add('-small')
        if (zoom < 0.87) {
          el.classList.add('-extra-small')
        }
      }
    }
  },
  setupLayout({ state }) {
    // first time load (or a workspace without layout): the default charts
    // where they belong, any other chart in the free space, then the charts
    // take the space left
    const layout: GridItem[] = defaultLayout
      .filter(item => state.panes[item.i])
      .map(item => ({ ...item }))

    for (const paneId in state.panes) {
      if (layout.find(item => item.i === paneId)) {
        continue
      }

      let space: GridSpace = findLargestAvailableSpace(initializeGrid(layout))

      // no free space: half of the biggest chart
      if (!space) {
        const biggest = layout.reduce((a, b) =>
          a.w * a.h >= b.w * b.h ? a : b
        )

        if (biggest.w > biggest.h) {
          const half = Math.max(1, Math.floor(biggest.w / 2))

          biggest.w -= half
          space = {
            x: biggest.x + biggest.w,
            y: biggest.y,
            w: half,
            h: biggest.h
          }
        } else {
          const half = Math.max(1, Math.floor(biggest.h / 2))

          biggest.h -= half
          space = {
            x: biggest.x,
            y: biggest.y + biggest.h,
            w: biggest.w,
            h: half
          }
        }
      }

      layout.push({ i: paneId, type: state.panes[paneId].type, ...space })
    }

    state.layout = growIntoFreeSpace(layout)

    // big screens (not car screens): bigger text
    if (
      window.innerWidth >= 1920 &&
      window.innerHeight >= 500 &&
      !IS_CAR_BROWSER
    ) {
      for (const paneId in state.panes) {
        state.panes[paneId].zoom = 1.25
      }
    }
  }
} as ActionTree<PanesState, ModulesState>

const mutations = {
  ADD_PANE: (state, pane: Pane) => {
    Vue.set(state.panes, pane.id, pane)
  },
  REMOVE_PANE: (state, id: string) => {
    Vue.delete(state.panes, id)
  },
  ADD_GRID_ITEM: (state, { pane, space }: { pane: Pane; space: GridSpace }) => {
    const item: GridItem = {
      i: pane.id,
      type: pane.type,
      x: space.x,
      y: space.y,
      w: space.w,
      h: space.h
    }

    state.layout.push(item)
  },
  REMOVE_GRID_ITEM: (state, index) => {
    state.layout.splice(index, 1)
  },
  UPDATE_LAYOUT: (state, items: GridItem[]) => {
    state.layout = items
  },
  TOGGLE_LAYOUT: state => {
    state.locked = !state.locked
  },
  SET_MARKETS_LISTENERS: (state, marketsListeners: MarketsListeners) => {
    state.marketsListeners = marketsListeners
  },
  SET_PANE_MARKETS: (
    state,
    { id, markets }: { id: string; markets: string[] }
  ) => {
    state.panes[id].markets = markets
  },
  CLEAR_PANE_AUTO_MARKETS: (state, id: string) => {
    if (state.panes[id]) {
      Vue.delete(state.panes[id], 'autoMarkets')
    }
  },
  SET_PANE_NAME: (state, { id, name }: { id: string; name: string }) => {
    state.panes[id].name = name
  },
  SET_PANE_ZOOM: (state, { id, zoom }: { id: string; zoom: number }) => {
    Vue.set(state.panes[id], 'zoom', zoom)
  },
  TOGGLE_SYNC_WITH_PARENT_FRAME: (state, paneId) => {
    const index = state.syncedWithParentFrame.indexOf(paneId)

    if (index !== -1) {
      state.syncedWithParentFrame.splice(index, 1)
    } else {
      state.syncedWithParentFrame.push(paneId)
    }
  }
} as MutationTree<PanesState>

export default {
  namespaced: true,
  state,
  getters,
  actions,
  mutations
} as Module<PanesState, ModulesState>
