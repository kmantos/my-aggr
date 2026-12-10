// what a backup / workspace / indicator / preset file holds, as a list of
// sections for the export and import dialogs (SummaryList.vue)

export interface SummarySection {
  // icon class (icon-*)
  icon: string
  title: string
  count?: number
  // one line per thing (first ones only, then "+N more")
  items?: string[]
  note?: string
}

const MAX_ITEMS = 8

function limit(items: string[]) {
  if (items.length <= MAX_ITEMS) {
    return items
  }

  return items
    .slice(0, MAX_ITEMS - 1)
    .concat(`+${items.length - MAX_ITEMS + 1} more`)
}

function plural(count: number, word: string) {
  return count + ' ' + word + (count === 1 ? '' : 's')
}

// exchange prefix off, upper case: "BINANCE:btcusdt" -> "BTCUSDT"
function marketName(market: string) {
  return (market.split(':').pop() || market).toUpperCase()
}

function getCharts(workspace: any) {
  const panes =
    (workspace &&
      workspace.states &&
      workspace.states.panes &&
      workspace.states.panes.panes) ||
    {}

  return Object.keys(panes)
    .filter(id => panes[id].type === 'chart')
    .map(id => ({ id, ...panes[id] }))
}

/**
 * one workspace file (or the workspace being exported)
 */
export function summarizeWorkspace(workspace: any): SummarySection[] {
  const charts = getCharts(workspace)
  const indicators = new Set<string>()

  for (const chart of charts) {
    const state = workspace.states[chart.id]

    for (const id in (state && state.indicators) || {}) {
      const indicator = state.indicators[id]
      indicators.add(indicator.displayName || indicator.name || id)
    }
  }

  const sections: SummarySection[] = [
    {
      icon: 'icon-dashboard',
      title: 'Charts',
      count: charts.length,
      items: limit(
        charts.map(chart => {
          const markets = (chart.markets || []).map(marketName)
          const shown = Array.from(new Set(markets)).slice(0, 3).join(', ')

          return (
            (chart.name || chart.id) +
            (markets.length
              ? ` — ${shown}${markets.length > 3 ? '…' : ''} (${plural(
                  markets.length,
                  'market'
                )})`
              : '')
          )
        })
      )
    }
  ]

  if (indicators.size) {
    sections.push({
      icon: 'icon-stamp',
      title: 'Indicators on the charts',
      count: indicators.size,
      items: limit(Array.from(indicators))
    })
  }

  if (workspace.states && workspace.states.settings) {
    sections.push({
      icon: 'icon-cog',
      title: 'Settings',
      note: 'Theme, sounds, alerts and chart display settings, the chart layout'
    })
  }

  return sections
}

/**
 * a full backup: rows of each database table
 */
export function summarizeTables(
  tables: { [name: string]: any[] },
  currentWorkspaceId?: string
): SummarySection[] {
  const sections: SummarySection[] = []
  const rows = (name: string) => (tables[name] || []).filter(Boolean)

  const workspaces = rows('workspaces')
    .slice()
    .sort(
      (a, b) =>
        (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
    )

  sections.push({
    icon: 'icon-dashboard',
    title: 'Workspaces',
    count: workspaces.length,
    items: limit(
      workspaces.map(
        workspace =>
          (workspace.name || workspace.id) +
          ' — ' +
          plural(getCharts(workspace).length, 'chart') +
          (workspace.id === currentWorkspaceId ? ' · open now' : '')
      )
    ),
    note: 'Each with its charts, markets, indicators on the charts and settings'
  })

  const indicators = rows('indicators')

  if (indicators.length) {
    sections.push({
      icon: 'icon-stamp',
      title: 'Saved indicators',
      count: indicators.length,
      items: limit(
        indicators.map(
          indicator => indicator.displayName || indicator.name || indicator.id
        )
      )
    })
  }

  const presets = rows('presets')

  if (presets.length) {
    sections.push({
      icon: 'icon-save',
      title: 'Presets',
      count: presets.length,
      items: limit(
        presets.map(preset =>
          String(preset.name || '')
            .split(':')
            .pop()
        )
      )
    })
  }

  const alertMarkets = rows('alerts').filter(
    market => market.alerts && market.alerts.length
  )
  const alertsCount = alertMarkets.reduce(
    (count, market) => count + market.alerts.length,
    0
  )

  if (alertsCount) {
    sections.push({
      icon: 'icon-warning',
      title: 'Price alerts',
      count: alertsCount,
      items: limit(
        alertMarkets.map(market => {
          const triggered = market.alerts.filter(
            alert => alert.triggered
          ).length
          const waiting = market.alerts.length - triggered

          return (
            marketName(market.market) +
            ' — ' +
            [
              waiting ? waiting + ' waiting' : '',
              triggered ? triggered + ' triggered' : ''
            ]
              .filter(Boolean)
              .join(', ')
          )
        })
      )
    })
  }

  const others = [
    ['colors', 'Saved colors', 'icon-edit'],
    ['sounds', 'Custom sounds', 'icon-music-note'],
    ['gifs', 'Saved GIFs', 'icon-star'],
    ['series', 'Saved series', 'icon-save']
  ]

  for (const [name, title, icon] of others) {
    const count = rows(name).length

    if (count) {
      sections.push({ icon, title, count })
    }
  }

  return sections
}
