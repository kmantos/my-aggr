export interface ScaleMargins {
  top: number
  bottom: number
}

const MIN_SIZE = 0.05

const round = (value: number) => Math.round(value * 100) / 100

export function overlaps(a: ScaleMargins, b: ScaleMargins) {
  return a.top < 1 - b.bottom - 0.001 && b.top < 1 - a.bottom - 0.001
}

/**
 * room for a new scale at the bottom of the chart (its own size): the scales
 * in the way move up, keeping their size (the candles' scale, "right", gets
 * shorter instead), each one right above the next
 * @returns the new scale's margins and the margins of the scales that moved
 */
export function stackAtBottom(
  scales: { [id: string]: ScaleMargins },
  size: number
) {
  size = Math.max(MIN_SIZE, Math.min(0.5, size || 0.16))

  const margins: ScaleMargins = { top: round(1 - size), bottom: 0 }
  const moved: { [id: string]: ScaleMargins } = {}

  // from the lowest one up
  const ids = Object.keys(scales).sort(
    (a, b) => scales[a].bottom - scales[b].bottom
  )

  let ceiling = margins.top

  for (const id of ids) {
    const scale = scales[id]
    const bottomEdge = 1 - scale.bottom

    if (bottomEdge <= ceiling + 0.001) {
      continue
    }

    let top = scale.top

    if (id !== 'right') {
      // same size, right above
      top = Math.max(0, ceiling - (bottomEdge - scale.top))
    }

    // never thinner than the minimum
    top = Math.min(top, ceiling - MIN_SIZE)

    moved[id] = { top: round(Math.max(0, top)), bottom: round(1 - ceiling) }
    ceiling = Math.max(0, top)
  }

  return { margins, moved }
}
