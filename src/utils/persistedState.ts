// What gets saved in a workspace: runtime-only values are left out, they are
// rebuilt when the page loads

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

  // panes: markets listeners are rebuilt from each pane's markets, the
  // layout's "moved" flags are the grid's own
  if (state.panes && state.layout) {
    delete state.marketsListeners

    if (Array.isArray(state.layout)) {
      for (const item of state.layout) {
        delete item.moved
      }
    }
  }

  // settings: the timeframes list is the app's own (defaults), not a choice
  if (state._id === 'settings') {
    delete state.timeframes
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

  return state
}
