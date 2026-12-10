import Vue from 'vue'

import { ActionTree, Module, MutationTree } from 'vuex'

import DEFAULTS_STATE from './defaultSettings.json'
import {
  getLinearShade,
  getLogShade,
  getLinearShadeText,
  joinRgba,
  splitColorCode
} from '@/utils/colors'
import { ModulesState } from '.'
import { AggregationLength } from '@/types/types'
import aggregatorService from '@/services/aggregatorService'
import audioService from '@/services/audioService'
import { getTimeframeForHuman } from '@/utils/helpers'
import { ACCENT_COLOR } from '@/utils/constants'

// favorite timeframes are also kept in the browser's local storage: they
// come back if the workspace loses them, and open tabs stay in sync (an old
// tab saving its settings can't wipe them)
const FAVORITE_TIMEFRAMES_KEY = 'favorite-timeframes'

function readFavoriteTimeframes(): { [timeframe: string]: string } | null {
  try {
    const favorites = JSON.parse(localStorage.getItem(FAVORITE_TIMEFRAMES_KEY))

    return favorites && typeof favorites === 'object' ? favorites : null
  } catch (error) {
    return null
  }
}

function saveFavoriteTimeframes(favorites: { [timeframe: string]: string }) {
  try {
    localStorage.setItem(FAVORITE_TIMEFRAMES_KEY, JSON.stringify(favorites))
  } catch (error) {
    // storage blocked: the workspace still has them
  }
}

// the app's background (always the same dark one)
const BACKGROUND_COLOR = 'rgb(15,19,31)'

export interface SettingsState {
  aggregationLength?: AggregationLength
  wsProxyUrl: string
  buyColor?: string
  sellColor?: string
  timezoneOffset?: number
  useAudio?: boolean
  audioVolume?: number
  sections?: string[]
  largeHeaders?: boolean
  chartHeaderAtBottom?: boolean
  timeframes?: { label: string; value: string }[]
  favoriteTimeframes?: { [timeframe: number]: string }
  showAlertsLabel: boolean
  chartRefreshRate: number
  // dashed lines at the highest and lowest price on screen (charts)
  showHighLow: boolean
  // candle info line on charts, coin stats in the chart headers
  showCandleInfo: boolean
  showMarketStats: boolean
  flipCharts: boolean
  showPriceWatermark: boolean
  smartPriceWatermark?: boolean
  indicatorDialogNavigation?: string
}

const state = Object.assign(
  {
    _id: 'settings'
  },
  DEFAULTS_STATE,
  {
    // charts use the local time by default
    timezoneOffset: new Date().getTimezoneOffset() * 60000 * -1
  }
) as SettingsState

const actions = {
  async boot({ state, commit, dispatch }) {
    commit('SYNC_CAR_MODE')

    const savedFavorites = readFavoriteTimeframes()

    if (
      savedFavorites &&
      Object.keys(savedFavorites).length &&
      !Object.keys(state.favoriteTimeframes || {}).length
    ) {
      commit('SET_FAVORITE_TIMEFRAMES', savedFavorites)
    } else {
      saveFavoriteTimeframes(state.favoriteTimeframes || {})
    }

    window.addEventListener('storage', event => {
      if (event.key !== FAVORITE_TIMEFRAMES_KEY) {
        return
      }

      const favorites = readFavoriteTimeframes()

      if (favorites) {
        commit('SET_FAVORITE_TIMEFRAMES', favorites)
      }
    })

    aggregatorService.dispatch({
      op: 'configureAggregator',
      data: { key: 'aggregationLength', value: state.aggregationLength }
    })

    if (state.wsProxyUrl) {
      aggregatorService.dispatch({
        op: 'configureAggregator',
        data: {
          key: 'wsProxyUrl',
          value: state.wsProxyUrl
        }
      })
    }

    dispatch('updateCSS')

    Vue.nextTick(() => {
      if (state.useAudio) {
        audioService.connect()
      } else {
        audioService.disconnect()
      }
    })
  },
  // the shades of the (dark) background, text and buy / sell colors
  updateCSS({ state }) {
    const backgroundScale = 1
    const themeBase = [0, 0, 0]
    const backgroundRgb = splitColorCode(BACKGROUND_COLOR)
    backgroundRgb[3] = 1
    const background100Rgb = getLinearShade(
      backgroundRgb,
      0.025 * backgroundScale
    )
    const background100 = joinRgba(background100Rgb)

    document.documentElement.style.setProperty(
      '--theme-background-base',
      BACKGROUND_COLOR
    )
    document.documentElement.style.setProperty(
      '--theme-base',
      joinRgba(themeBase)
    )
    document.documentElement.style.setProperty(
      '--theme-base-o25',
      joinRgba([...themeBase.slice(0, 3), 0.25])
    )
    document.documentElement.style.setProperty(
      '--theme-base-o50',
      joinRgba([...themeBase.slice(0, 3), 0.5])
    )
    document.documentElement.style.setProperty(
      '--theme-background-75',
      joinRgba(getLinearShade(backgroundRgb, -0.25 * backgroundScale))
    )
    document.documentElement.style.setProperty(
      '--theme-background-50',
      joinRgba(getLinearShade(backgroundRgb, -0.5 * backgroundScale))
    )
    document.documentElement.style.setProperty(
      '--theme-background-100',
      background100
    )
    document.documentElement.style.setProperty(
      '--theme-background-150',
      joinRgba(getLinearShade(backgroundRgb, 0.075 * backgroundScale, 0.05))
    )
    document.documentElement.style.setProperty(
      '--theme-background-200',
      joinRgba(getLinearShade(backgroundRgb, 0.2 * backgroundScale))
    )
    document.documentElement.style.setProperty(
      '--theme-background-300',
      joinRgba(getLinearShade(backgroundRgb, 0.3 * backgroundScale))
    )

    document.documentElement.style.setProperty(
      '--theme-background-o75',
      `rgba(${background100Rgb[0]}, ${background100Rgb[1]},${background100Rgb[2]}, .75)`
    )
    document.documentElement.style.setProperty(
      '--theme-background-o20',
      `rgba(${background100Rgb[0]}, ${background100Rgb[1]},${background100Rgb[2]}, .2)`
    )

    const textColorRgb = getLinearShadeText(backgroundRgb, 0.75)
    const textColor = joinRgba(textColorRgb)

    document.documentElement.style.setProperty(
      '--theme-color-base',
      joinRgba(getLinearShadeText(backgroundRgb, 1))
    )
    document.documentElement.style.setProperty('--theme-color-100', textColor)

    const colorScale = 0.5
    document.documentElement.style.setProperty(
      '--theme-color-50',
      joinRgba(getLinearShade(textColorRgb, -0.2 * -colorScale))
    )
    document.documentElement.style.setProperty(
      '--theme-color-200',
      joinRgba(getLinearShade(textColorRgb, 0.1 * -colorScale))
    )
    document.documentElement.style.setProperty(
      '--theme-color-o75',
      `rgba(${textColorRgb[0]}, ${textColorRgb[1]},${textColorRgb[2]}, .75)`
    )
    document.documentElement.style.setProperty(
      '--theme-color-o50',
      `rgba(${textColorRgb[0]}, ${textColorRgb[1]},${textColorRgb[2]}, .5)`
    )
    document.documentElement.style.setProperty(
      '--theme-color-o20',
      `rgba(${textColorRgb[0]}, ${textColorRgb[1]},${textColorRgb[2]}, .2)`
    )
    document.documentElement.style.setProperty(
      '--theme-color-o10',
      `rgba(${textColorRgb[0]}, ${textColorRgb[1]},${textColorRgb[2]}, .1)`
    )

    const buyRgb = splitColorCode(state.buyColor)

    document.documentElement.style.setProperty(
      '--theme-buy-base',
      state.buyColor
    )
    document.documentElement.style.setProperty(
      '--theme-buy-100',
      joinRgba(
        getLogShade(buyRgb, 0.1 * backgroundScale, 0.1 * backgroundScale)
      )
    )
    document.documentElement.style.setProperty(
      '--theme-buy-200',
      joinRgba(
        getLogShade(buyRgb, 0.5 * backgroundScale, 0.5 * backgroundScale)
      )
    )
    document.documentElement.style.setProperty(
      '--theme-buy-50',
      joinRgba(getLogShade(buyRgb, -0.2 * backgroundScale))
    )
    document.documentElement.style.setProperty(
      '--theme-buy-color',
      joinRgba(getLinearShadeText(buyRgb, 1, null, 0.125))
    )

    // UI accent (buttons, toggles, sliders, menu): independent from trade colors
    const accentRgb = splitColorCode(ACCENT_COLOR)

    document.documentElement.style.setProperty(
      '--theme-accent-base',
      ACCENT_COLOR
    )
    document.documentElement.style.setProperty(
      '--theme-accent-100',
      joinRgba(
        getLogShade(accentRgb, 0.1 * backgroundScale, 0.1 * backgroundScale)
      )
    )
    document.documentElement.style.setProperty(
      '--theme-accent-200',
      joinRgba(
        getLogShade(accentRgb, 0.5 * backgroundScale, 0.5 * backgroundScale)
      )
    )
    document.documentElement.style.setProperty(
      '--theme-accent-50',
      joinRgba(getLogShade(accentRgb, -0.2 * backgroundScale))
    )
    document.documentElement.style.setProperty(
      '--theme-accent-color',
      joinRgba(getLinearShadeText(accentRgb, 1, null, 0.125))
    )

    const sellRgb = splitColorCode(state.sellColor)

    document.documentElement.style.setProperty(
      '--theme-sell-base',
      state.sellColor
    )
    document.documentElement.style.setProperty(
      '--theme-sell-100',
      joinRgba(
        getLogShade(sellRgb, 0.1 * backgroundScale, 0.1 * backgroundScale)
      )
    )
    document.documentElement.style.setProperty(
      '--theme-sell-200',
      joinRgba(
        getLogShade(sellRgb, 0.5 * backgroundScale, 0.5 * backgroundScale)
      )
    )
    document.documentElement.style.setProperty(
      '--theme-sell-50',
      joinRgba(getLogShade(sellRgb, -0.2 * backgroundScale))
    )
    document.documentElement.style.setProperty(
      '--theme-sell-color',
      joinRgba(getLinearShadeText(sellRgb, 1, null, 0.125))
    )
  },
  setAudioVolume({ commit, state }, volume: number) {
    commit('SET_AUDIO_VOLUME', volume)

    audioService.setVolume(volume)

    // 0% is just silent, sound stays on (raising the volume again works)
    if (volume && !state.useAudio) {
      commit('TOGGLE_AUDIO', true)
    }
  }
} as ActionTree<SettingsState, ModulesState>

const mutations = {
  SET_AGGREGATION_LENGTH(state, value: AggregationLength) {
    // none to 100ms
    state.aggregationLength = Math.min(
      100,
      Math.max(0, +value || 0)
    ) as AggregationLength

    aggregatorService.dispatch({
      op: 'configureAggregator',
      data: { key: 'aggregationLength', value: state.aggregationLength }
    })
  },
  SET_WS_PROXY_URL(state, value) {
    state.wsProxyUrl = value || null

    aggregatorService.dispatch({
      op: 'configureAggregator',
      data: {
        key: 'wsProxyUrl',
        value: state.wsProxyUrl
      }
    })
  },
  TOGGLE_SECTION(state, value) {
    const index = state.sections.indexOf(value)

    if (index === -1) {
      state.sections.push(value)
    } else {
      state.sections.splice(index, 1)
    }
  },
  TOGGLE_AUDIO(state, value) {
    state.useAudio = value ? true : false

    if (state.useAudio) {
      audioService.connect()
    } else {
      audioService.disconnect()
    }
  },
  SET_AUDIO_VOLUME(state, value) {
    state.audioVolume = value
  },
  SET_TIMEZONE_OFFSET(state, value) {
    state.timezoneOffset = +value || 0
  },
  // "Car mode": bigger headers, at the bottom of the charts
  TOGGLE_LARGE_HEADERS(state) {
    state.largeHeaders = !state.largeHeaders
    state.chartHeaderAtBottom = state.largeHeaders
  },
  // the header at the bottom is part of car mode (was its own setting)
  SYNC_CAR_MODE(state) {
    state.chartHeaderAtBottom = !!state.largeHeaders
  },
  TOGGLE_FAVORITE_TIMEFRAME(state, value) {
    if (typeof state.favoriteTimeframes[value] === 'undefined') {
      Vue.set(state.favoriteTimeframes, value, getTimeframeForHuman(value))
    } else {
      Vue.delete(state.favoriteTimeframes, value)
    }

    saveFavoriteTimeframes(state.favoriteTimeframes)
  },
  SET_FAVORITE_TIMEFRAMES(state, favorites) {
    state.favoriteTimeframes = { ...favorites }
  },
  TOGGLE_ALERTS_LABEL(state) {
    state.showAlertsLabel = !state.showAlertsLabel
  },
  SET_CHART_REFRESH_RATE(state, value) {
    // 100ms to 1s
    state.chartRefreshRate = Math.min(1000, Math.max(100, +value || 0))
  },
  TOGGLE_HIGH_LOW(state) {
    state.showHighLow = !state.showHighLow
  },
  TOGGLE_CANDLE_INFO(state) {
    state.showCandleInfo = !state.showCandleInfo
  },
  TOGGLE_MARKET_STATS(state) {
    state.showMarketStats = !state.showMarketStats
  },
  TOGGLE_CHART_FLIP(state) {
    state.flipCharts = !state.flipCharts
  },
  TOGGLE_SMART_PRICE_WATERMARK(state) {
    state.smartPriceWatermark = state.smartPriceWatermark === false
  },
  TOGGLE_PRICE_WATERMARK(state) {
    state.showPriceWatermark = !state.showPriceWatermark
  },
  SET_INDICATOR_DIALOG_NAVIGATION(state, value) {
    state.indicatorDialogNavigation = JSON.stringify(value)
  }
} as MutationTree<SettingsState>

export default {
  namespaced: true,
  state,
  actions,
  mutations
} as Module<SettingsState, ModulesState>
