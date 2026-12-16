import dialogService from '@/services/dialogService'
import workspacesService from '@/services/workspacesService'
import {
  downloadAnything,
  randomString,
  sleep,
  uniqueName
} from '@/utils/helpers'
import { scheduleSync } from '@/utils/store'
import {
  PriceScaleMargins,
  PriceScaleMode,
  SeriesOptions,
  SeriesOptionsMap,
  SeriesType
} from 'lightweight-charts'
import Vue from 'vue'
import { overlaps, ScaleMargins, stackAtBottom } from '@/utils/priceScales'
import { MutationTree, ActionTree, GetterTree, Module } from 'vuex'
import { ModulesState } from '..'
import merge from 'lodash.merge'
import { parseAmount } from '@/utils/helpers'

import defaultThresholds from '@/store/defaultThresholds.json'

// a stream threshold: trades from this amount show up (the last one can be
// a maximum), bigger thresholds play stronger sounds
export interface Threshold {
  id: string
  amount: number
  max?: boolean
}

// the stream's 3 lists and the bubbles' 3 lists (the thresholds component
// edits them by "type"): spot trades, futures trades and liquidations
export type StreamThresholdsType =
  | 'streamSpot'
  | 'streamFutures'
  | 'streamLiquidations'
  | 'bubbleSpot'
  | 'bubbleFutures'
  | 'bubbleLiquidations'

export const STREAM_THRESHOLDS_TYPES: StreamThresholdsType[] = [
  'streamSpot',
  'streamFutures',
  'streamLiquidations',
  'bubbleSpot',
  'bubbleFutures',
  'bubbleLiquidations'
]

// default amounts of each list
const DEFAULT_STREAM_AMOUNTS: { [type in StreamThresholdsType]: number[] } = {
  streamSpot: defaultThresholds.spot,
  streamFutures: defaultThresholds.futures,
  streamLiquidations: defaultThresholds.liquidations,
  bubbleSpot: defaultThresholds.bubbleSpot,
  bubbleFutures: defaultThresholds.bubbleFutures,
  bubbleLiquidations: defaultThresholds.bubbleLiquidations
}

export function getDefaultStreamThresholds(
  type: StreamThresholdsType
): Threshold[] {
  return DEFAULT_STREAM_AMOUNTS[type].map(amount => ({
    id: randomString(8),
    amount
  }))
}

// trades the stream history keeps (Total trades)
export const DEFAULT_STREAM_MAX_TRADES = 100
export const MAX_STREAM_MAX_TRADES = 1000

export interface PriceScaleSettings {
  scaleMargins?: PriceScaleMargins
  mode?: PriceScaleMode
}

export type IndicatorEditorWordWrapOption =
  | 'off'
  | 'on'
  | 'wordWrapColumn'
  | 'bounded'

export interface IndicatorEditorOptions {
  fontSize?: number
  wordWrap?: IndicatorEditorWordWrapOption
}

export interface IndicatorSettings {
  id?: string
  libraryId?: string
  name?: string
  displayName?: string
  description?: string
  enabled?: boolean
  script?: string
  optionsDefinitions?: { [key: string]: any }
  options?: SeriesOptions<SeriesType>
  createdAt?: number
  updatedAt?: number
  unsavedChanges?: boolean
  series?: string[]
  version?: string
  preview?: Blob
}
export interface ChartPaneState {
  _id?: string
  indicators?: { [id: string]: IndicatorSettings }
  indicatorOrder?: string[]
  priceScales: { [id: string]: PriceScaleSettings }
  layouting: boolean | string
  timeframe: number
  indicatorsErrors: { [indicatorId: string]: string }
  barSpacing: number
  // live trades stream (always on): trades pop in at the bottom left and
  // fade out, the history (hover / tap the stream) keeps the last ones
  streamShowSpot: boolean
  streamShowFutures: boolean
  streamShowLiquidations: boolean
  // market symbol on each trade
  streamShowPairs: boolean
  // the parts of a streamed trade (its amount is always shown)
  streamShowIcon: boolean
  streamShowPrice: boolean
  streamShowPill: boolean
  // trades the history keeps ("Total trades")
  streamMaxTrades: number
  // stream colors (null: the app's buy / sell colors)
  streamBuyColor: string
  streamSellColor: string
  // the chart's sounds (streamed trades from these amounts)
  audioMuted: boolean
  audioMinSpot: number
  audioMinFutures: number
  audioMinLiquidation: number
  // seconds a streamed trade stays before fading out
  streamDuration: number
  streamSpot: Threshold[]
  streamFutures: Threshold[]
  streamLiquidations: Threshold[]
  // very big trades as bubbles on the chart (Stream > Bubbles), from the
  // first amount of their list, bigger for each next amount
  bubbles: boolean
  bubbleShowSpot: boolean
  bubbleShowFutures: boolean
  bubbleShowLiquidations: boolean
  // the bubbles' trades stay in the stream as long as their bubble
  bubbleStreamKeep: boolean
  bubbleSpot: Threshold[]
  bubbleFutures: Threshold[]
  bubbleLiquidations: Threshold[]
}

const getters = {
  getThreshold: state => (id: string) => {
    for (const type of STREAM_THRESHOLDS_TYPES) {
      const threshold = (state[type] || []).find(t => t.id === id)

      if (threshold) {
        return threshold
      }
    }
  }
} as GetterTree<ChartPaneState, ModulesState>

const state = {
  indicatorsErrors: {},
  indicators: {},
  indicatorOrder: [],
  priceScales: {
    right: {
      scaleMargins: {
        top: 0.04,
        bottom: 0.26
      }
    }
  },
  layouting: false,
  timeframe: 60,
  barSpacing: null,
  streamShowSpot: true,
  streamShowFutures: true,
  streamShowLiquidations: true,
  streamShowPairs: false,
  streamShowIcon: true,
  streamShowPrice: true,
  streamShowPill: true,
  streamMaxTrades: DEFAULT_STREAM_MAX_TRADES,
  streamBuyColor: null,
  streamSellColor: null,
  audioMuted: false,
  audioMinSpot: 100000,
  audioMinFutures: 1000000,
  audioMinLiquidation: 0,
  streamDuration: 10,
  streamSpot: [],
  streamFutures: [],
  streamLiquidations: [],
  bubbles: true,
  bubbleShowSpot: true,
  bubbleShowFutures: true,
  bubbleShowLiquidations: true,
  bubbleStreamKeep: true,
  bubbleSpot: [],
  bubbleFutures: [],
  bubbleLiquidations: []
} as ChartPaneState

const actions = {
  async boot({ state }) {
    state.indicatorsErrors = {} // let chart recalculate potential errors
    state.layouting = false // start without layouting overlay

    // new charts (and lists never edited): default amounts
    for (const type of STREAM_THRESHOLDS_TYPES) {
      if (!Array.isArray(state[type]) || state[type].length < 2) {
        Vue.set(state, type, getDefaultStreamThresholds(type))
      }
    }

    const indicatorsIds = Object.keys(state.indicators)

    if (!indicatorsIds.length) {
      const indicators = await workspacesService.getIndicators()

      for (const indicator of indicators) {
        if ((indicator as any).enabled !== true) {
          continue
        }

        const id = `_${randomString()}`
        Vue.set(state.indicators, id, {
          ...indicator,
          id,
          libraryId: indicator.id,
          series: []
        })
        indicatorsIds.push(id)
      }

      scheduleSync(state)
    }

    if (state.indicatorOrder.length !== indicatorsIds.length) {
      state.indicatorOrder = indicatorsIds
    }
  },
  addIndicator({ commit, state }, indicator) {
    const id = `_${randomString()}`
    const libraryId = indicator.id || indicator.libraryId
    indicator = {
      id,
      libraryId,
      name: uniqueName(
        indicator.name,
        Object.keys(state.indicators).map(
          indicatorId => state.indicators[indicatorId].name
        ),
        false,
        '2'
      ),
      script: indicator.script || 'line(avg_close(bar))',
      createdAt: indicator.createdAt,
      updatedAt: indicator.updatedAt,
      options: {
        priceScaleId: indicator.priceScaleId || libraryId || id,
        ...indicator.options
      }
    }

    const movedScales = placeNewIndicator(state, indicator)

    commit('ADD_INDICATOR', indicator)
    commit('UPDATE_INDICATOR_DISPLAY_NAME', indicator.id)

    for (const scaleId in movedScales) {
      commit('SET_PRICE_SCALE', {
        id: scaleId,
        priceScale: {
          ...state.priceScales[scaleId],
          scaleMargins: movedScales[scaleId]
        }
      })
    }

    if (indicator.options.scaleMargins) {
      commit('SET_PRICE_SCALE', {
        id: indicator.options.priceScaleId,
        priceScale: {
          ...state.priceScales[indicator.options.priceScaleId],
          scaleMargins: indicator.options.scaleMargins
        }
      })
    }

    return indicator.id
  },

  async duplicateIndicator({ state, dispatch }, id) {
    const indicator = merge({}, state.indicators[id])

    const indicators = Object.values(state.indicators)
    indicator.name = uniqueName(
      indicator.name,
      indicators.map(indicator => indicator.name)
    )
    delete indicator.id
    delete indicator.libraryId
    delete indicator.updatedAt
    delete indicator.createdAt
    delete indicator.enabled
    delete indicator.series
    delete indicator.optionsDefinitions
    delete (indicator as any).model // past releases might have included this, force remove

    const duplicatedIndicatorId = await dispatch('addIndicator', indicator)

    dialogService.openIndicator(state._id, duplicatedIndicatorId)
  },

  async downloadIndicator({ state }, indicatorId) {
    const indicator = state.indicators[indicatorId]

    const presets = await workspacesService.getAllPresets(
      `indicator:${indicator.libraryId}`
    )

    await downloadAnything(
      {
        type: 'indicator',
        name: indicator.name,
        data: {
          libraryId: indicator.libraryId,
          displayName: indicator.displayName,
          options: indicator.options,
          description: indicator.description,
          script: indicator.script,
          createdAt: indicator.createdAt,
          updatedAt: indicator.updatedAt,
          presets
        }
      },
      'indicator_' + (indicator.displayName || indicator.name)
    )
  },

  toggleSerieVisibility({ commit, state }, id) {
    commit('SET_INDICATOR_OPTION', {
      id,
      key: 'visible',
      value:
        !state.indicators[id].options ||
        typeof state.indicators[id].options.visible === 'undefined'
          ? false
          : !state.indicators[id].options.visible
    })
  },
  setIndicatorOption({ commit, state }, { id, key, value, silent }) {
    try {
      value = JSON.parse(value)
    } catch (error) {
      // empty
    }

    if (state.indicators[id] && state.indicators[id].options[key] === value) {
      return
    }

    commit('SET_INDICATOR_OPTION', { id, key, value, silent })

    if (key !== 'priceScaleId' && !state.indicators[id].unsavedChanges) {
      commit('FLAG_INDICATOR_AS_UNSAVED', id)
    }

    if (state.indicators[id].name.indexOf(key) !== -1) {
      commit('UPDATE_INDICATOR_DISPLAY_NAME', id)
    }
  },
  async removeIndicator(
    { state, commit, dispatch },
    { id, confirm = true }: { id: string; confirm?: boolean }
  ) {
    if (
      dialogService.mountedComponents.indicator &&
      dialogService.mountedComponents.indicator.indicatorId === id
    ) {
      await dialogService.mountedComponents.indicator.close()
    }

    if (state.indicators[id].unsavedChanges && confirm) {
      const output = await dialogService.confirm({
        title: 'Save changes?',
        message: `Indicator has unsaved&nbsp;changes&nbsp;<i class="icon-warning"></i>`,
        cancel: 'Discard',
        ok: 'Save',
        cancelClass: '-red -text',
        actions: [
          {
            label: 'Cancel',
            callback: () => 2
          }
        ],
        html: true
      })

      if (output === null || output === 2) {
        return
      }

      if (output) {
        await dispatch('saveIndicator', id)
      }
    }

    commit('REMOVE_INDICATOR', id)

    await sleep(100)
  },
  async saveIndicator({ state, commit, dispatch }, id) {
    await workspacesService.saveIndicator(state.indicators[id])

    commit('FLAG_INDICATOR_AS_SAVED', id)

    await dispatch('syncIndicator', state.indicators[id])
  },
  renameIndicator({ commit, state }, { id, name }) {
    const indicator = state.indicators[id]
    indicator.name = name
    commit('UPDATE_INDICATOR_DISPLAY_NAME', id)
  },
  syncIndicator({ rootState }, indicator: IndicatorSettings) {
    for (const paneId in rootState.panes.panes) {
      for (const otherPaneIndicatorId in rootState[paneId].indicators) {
        if (otherPaneIndicatorId === indicator.id) {
          continue
        }

        const otherPaneIndicator = rootState[paneId].indicators[
          otherPaneIndicatorId
        ] as IndicatorSettings

        if (
          otherPaneIndicator &&
          otherPaneIndicator.libraryId === indicator.libraryId &&
          !otherPaneIndicator.unsavedChanges
        ) {
          otherPaneIndicator.options = merge({}, indicator.options)

          this.commit(paneId + '/SET_INDICATOR_SCRIPT', {
            id: otherPaneIndicator.id
          })
        }
      }
    }
  },
  async undoIndicator({ state, commit }, { libraryId, indicatorId }) {
    const savedIndicator = await workspacesService.getIndicator(libraryId)

    if (!savedIndicator) {
      this.dispatch('app/showNotice', {
        title: `Indicator ${libraryId} doesn't exist in your library, nothing to rollback to.`,
        type: 'error'
      })
      return
    }

    const oldOptions = state.indicators[indicatorId].options as any
    const newOptions = savedIndicator.options as any

    state.indicators[indicatorId] = {
      ...savedIndicator,
      id: indicatorId,
      libraryId,
      options: {
        ...newOptions,
        priceScaleId: oldOptions.priceScaleId,
        scaleMargins: oldOptions.scaleMargins
      } as any
    }

    commit('SET_INDICATOR_SCRIPT', { id: indicatorId })
  },
  setTimeframe({ rootState, commit }, timeframe) {
    if ((window.event as any).shiftKey) {
      for (const id in rootState.panes.panes) {
        const type = rootState.panes.panes[id].type
        if (type === 'chart' && rootState[id].timeframe !== timeframe) {
          this.commit(id + '/SET_TIMEFRAME', timeframe)
        }
      }
    } else {
      commit('SET_TIMEFRAME', timeframe)
    }
  }
} as ActionTree<ChartPaneState, ModulesState>

const mutations = {
  // stream settings (the thresholds component commits the threshold ones)
  TOGGLE_STREAM_PREFERENCE(state, key: string) {
    state[key] = !state[key]
  },
  SET_STREAM_COLOR(state, { side, value }: { side: 'buy' | 'sell'; value }) {
    state[side === 'buy' ? 'streamBuyColor' : 'streamSellColor'] = value
  },
  SET_AUDIO_MIN(
    state,
    { type, value }: { type: 'spot' | 'futures' | 'liquidation'; value: string }
  ) {
    const amount = parseAmount(value)
    const key = {
      spot: 'audioMinSpot',
      futures: 'audioMinFutures',
      liquidation: 'audioMinLiquidation'
    }[type]

    if (key && !isNaN(amount) && amount >= 0) {
      state[key] = amount
    }
  },
  SET_STREAM_DURATION(state, seconds: number) {
    state.streamDuration = Math.min(10, Math.max(1, Math.round(+seconds || 10)))
  },
  // whole number between 1 and 1000, invalid input keeps the current value
  SET_STREAM_MAX_TRADES(state, value) {
    const count = Math.round(+value)

    if (!isNaN(count) && count >= 1) {
      state.streamMaxTrades = Math.min(MAX_STREAM_MAX_TRADES, count)
    }
  },
  SET_THRESHOLD_AMOUNT(state, { id, value }) {
    const threshold = this.getters[state._id + '/getThreshold'](id)

    if (threshold) {
      threshold.amount = parseAmount(value)
    }
  },
  TOGGLE_THRESHOLD_MAX(state, id) {
    const threshold = this.getters[state._id + '/getThreshold'](id)

    if (threshold) {
      Vue.set(threshold, 'max', !threshold.max)
    }
  },
  ADD_THRESHOLD(state, type: StreamThresholdsType) {
    const list = state[type]

    list.push({
      id: randomString(8),
      amount: list[list.length - 1].amount * 2
    })
  },
  DELETE_THRESHOLD(state, id: string) {
    for (const type of STREAM_THRESHOLDS_TYPES) {
      const index = state[type].findIndex(t => t.id === id)

      if (index !== -1) {
        state[type].splice(index, 1)
        return
      }
    }
  },
  SET_INDICATOR_SERIES(state, { id, series }) {
    state.indicators[id].series = series
  },
  SET_INDICATOR_ERROR(state, { id, error }) {
    if (error) {
      Vue.set(state.indicatorsErrors, id, error)
    } else {
      Vue.set(state.indicatorsErrors, id, null)
    }
  },
  SET_INDICATOR_OPTIONS_DEFINITIONS(state, { id, optionsDefinitions }) {
    Vue.set(state.indicators[id], 'optionsDefinitions', optionsDefinitions)
  },
  SET_TIMEFRAME(state, value) {
    state.timeframe = value
  },
  ADD_INDICATOR(state, indicator) {
    Vue.set(state.indicators, indicator.id, indicator)
    state.indicatorOrder.push(indicator.id)
  },
  REMOVE_INDICATOR(state, id) {
    Vue.delete(state.indicators, id)
    state.indicatorOrder.splice(state.indicatorOrder.indexOf(id), 1)
  },
  SET_INDICATOR_OPTION(state, { id, key, value }) {
    if (!state.indicators[id]) {
      state.indicators[id] = {}
    }

    if (!state.indicators[id].options) {
      state.indicators[id].options = {} as SeriesOptions<keyof SeriesOptionsMap>
    }

    Vue.set(state.indicators[id].options, key, value)
  },
  SET_INDICATOR_SCRIPT(state, payload) {
    if (typeof payload.value === 'undefined') {
      return
    }

    if (state.indicators[payload.id].script !== payload.value) {
      this.commit(state._id + '/FLAG_INDICATOR_AS_UNSAVED', payload.id)
    }

    Vue.set(state.indicators[payload.id], 'script', payload.value)
  },
  FLAG_INDICATOR_AS_UNSAVED(state, id) {
    Vue.set(state.indicators[id], 'unsavedChanges', true)
  },
  FLAG_INDICATOR_AS_SAVED(state, id) {
    Vue.set(state.indicators[id], 'unsavedChanges', false)
  },
  TOGGLE_LAYOUTING(state, indicatorId: string) {
    if (typeof indicatorId === 'string' && !state.layouting) {
      state.layouting = indicatorId
    } else {
      state.layouting = !state.layouting
    }
  },
  UPDATE_INDICATOR_DISPLAY_NAME(state, id) {
    const displayName = state.indicators[id].name.replace(
      /\{([\w\d_]+)\}/g,
      (match, key) => state.indicators[id].options[key] || ''
    )
    Vue.set(state.indicators[id], 'displayName', displayName)
  },
  SET_PRICE_SCALE(state, { id, priceScale }) {
    if (!priceScale) {
      Vue.delete(state.priceScales, id)
      return
    }

    for (const indicatorId in state.indicators) {
      const options = state.indicators[indicatorId].options as any
      if (options && options.priceScaleId === id) {
        options.scaleMargins = priceScale.scaleMargins
      }
    }

    // new scales too (ex: added by an indicator): reactive
    Vue.set(state.priceScales, id, priceScale)
  },
  SET_BAR_SPACING(state, value) {
    state.barSpacing = value
  },
  UPDATE_INDICATOR_ORDER(state, { id, position }) {
    state.indicatorOrder = state.indicatorOrder.filter(a => !!a)

    if (!state.indicatorOrder.length) {
      state.indicatorOrder = Object.keys(state.indicators)
    }

    const currentIndex = state.indicatorOrder.indexOf(id)

    if (currentIndex !== -1) {
      state.indicatorOrder.splice(currentIndex, 1)
    }

    position = Math.min(position, state.indicatorOrder.length)
    state.indicatorOrder.splice(position, 0, id)
  }
} as MutationTree<ChartPaneState>

export default {
  namespaced: true,
  state,
  getters,
  actions,
  mutations
} as Module<ChartPaneState, ModulesState>

/**
 * a new indicator gets its own price scale (draggable on its own), at the
 * bottom of the chart when its default spot is taken: the scales in the way
 * move up (see stackAtBottom). The candles' scale ("right") is left as is
 */
function placeNewIndicator(
  state: ChartPaneState,
  indicator
): { [id: string]: ScaleMargins } {
  const options = indicator.options
  const scaleId = options.priceScaleId

  if (scaleId === 'right') {
    return {}
  }

  // scales in use, with their margins
  const scales: { [id: string]: ScaleMargins } = {}

  for (const id in state.indicators) {
    const otherId =
      state.indicators[id].options && state.indicators[id].options.priceScaleId
    const priceScale = otherId && state.priceScales[otherId]

    if (priceScale && priceScale.scaleMargins) {
      scales[otherId] = priceScale.scaleMargins
    }
  }

  if (scales[scaleId]) {
    options.priceScaleId = indicator.id
  }

  const margins: ScaleMargins = options.scaleMargins || {
    top: 0.84,
    bottom: 0
  }

  if (!Object.keys(scales).some(id => overlaps(scales[id], margins))) {
    return {}
  }

  const placement = stackAtBottom(scales, 1 - margins.top - margins.bottom)

  options.scaleMargins = placement.margins

  return placement.moved
}
