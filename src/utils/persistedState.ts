// What gets saved in a workspace: runtime-only values are left out, they are
// rebuilt when the page loads

/**
 * Trades pane settings: thresholds amounts only (sounds are fixed, see
 * thresholdSounds.ts) and no list for a hidden type (trades or liquidations),
 * it comes back with the default amounts
 */
export function cleanTradesSettings(settings: any) {
  if (!settings) {
    return
  }

  if (settings.showTrades === false) {
    delete settings.thresholds
  }

  if (!settings.showLiquidations) {
    delete settings.liquidations
  }

  for (const type of ['thresholds', 'liquidations']) {
    if (!Array.isArray(settings[type])) {
      continue
    }

    for (const threshold of settings[type]) {
      delete threshold.buyAudio
      delete threshold.sellAudio
      delete threshold.buyColor
      delete threshold.sellColor
    }
  }
}

/**
 * Clean copy of a store module state, ready to be saved
 */
export function cleanPersistedState(state: any) {
  state = JSON.parse(JSON.stringify(state))

  for (const prop in state) {
    if (prop[0] === '_' && prop !== '_id') {
      delete state[prop]
    }
  }

  // panes: markets listeners are rebuilt from each pane's markets
  if (state.panes && state.layout) {
    delete state.marketsListeners

    for (const id in state.panes) {
      cleanTradesSettings(state.panes[id].settings)
    }
  }

  // chart pane: errors, layouting overlay and options definitions are
  // recomputed by the chart
  if (state.indicators) {
    delete state.indicatorsErrors
    delete state.layouting

    for (const id in state.indicators) {
      delete state.indicators[id].optionsDefinitions
    }
  }

  // trades pane
  if (state.thresholds || state.liquidations) {
    cleanTradesSettings(state)
  }

  return state
}
