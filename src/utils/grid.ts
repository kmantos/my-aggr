import store from '@/store'
import { GRID_COLS } from './constants'
import { sleep } from './helpers'

export interface GridSpace {
  x?: number
  y?: number
  w?: number
  h?: number
}

export interface GridItem extends GridSpace {
  i: string
  type?: string
}

type GridAvailability = boolean[][]

export function forceResizeItem(item: GridItem) {
  const paneElement = document.getElementById(item.i)

  if (paneElement) {
    const gridItemElement = paneElement.parentElement as any
    gridItemElement.__vue__.$emit(
      'resized',
      item.i,
      item.h,
      item.w,
      gridItemElement.clientWidth,
      gridItemElement.clientHeight
    )
  }
}

export function initializeGrid(layout: GridItem[]) {
  const GRID_ROWS = GRID_COLS

  // Create a 2D array filled with false (unoccupied)
  const grid: GridAvailability = Array.from({ length: GRID_ROWS }, () =>
    Array(GRID_COLS).fill(false)
  )

  // Mark the occupied spaces based on the current layout
  layout.forEach(item => {
    for (let row = item.y; row < item.y + item.h; row++) {
      for (let col = item.x; col < item.x + item.w; col++) {
        // Check boundaries to avoid errors
        if (row < GRID_ROWS && col < GRID_COLS) {
          grid[row][col] = true // Mark as occupied
        }
      }
    }
  })

  return grid
}

type GrowDirection = 'right' | 'down' | 'left' | 'up'

// is the row / column next to the item (in that direction) free and inside
// the grid?
function canGrow(layout: GridItem[], item: GridItem, direction: GrowDirection) {
  const x = direction === 'right' ? item.x + item.w : item.x - 1
  const y = direction === 'down' ? item.y + item.h : item.y - 1
  const horizontal = direction === 'right' || direction === 'left'
  const edge = horizontal ? x : y

  if (edge < 0 || edge >= GRID_COLS) {
    return false
  }

  return !layout.some(
    other =>
      other !== item &&
      (horizontal
        ? other.x <= x &&
          x < other.x + other.w &&
          other.y < item.y + item.h &&
          item.y < other.y + other.h
        : other.y <= y &&
          y < other.y + other.h &&
          other.x < item.x + item.w &&
          item.x < other.x + other.w)
  )
}

/**
 * the items take the free space around them (right, then down, left, up),
 * ex: the space of removed panes
 */
export function growIntoFreeSpace(layout: GridItem[]) {
  const directions: GrowDirection[] = ['right', 'down', 'left', 'up']
  let grown = true

  while (grown) {
    grown = false

    for (const item of layout) {
      for (const direction of directions) {
        while (canGrow(layout, item, direction)) {
          if (direction === 'right') {
            item.w++
          } else if (direction === 'down') {
            item.h++
          } else if (direction === 'left') {
            item.x--
            item.w++
          } else {
            item.y--
            item.h++
          }

          grown = true
        }
      }
    }
  }

  return layout
}

// a line between charts that can be dragged (layout unlocked, see Panes.vue)
export interface GridBorder {
  // vertical: charts on its left / right, horizontal: charts above / under
  vertical: boolean
  // grid column (vertical) or row (horizontal) of the line
  line: number
  // where it starts and ends along the line (rows or columns)
  start: number
  end: number
  // the charts ending on the line (left / above) and starting on it
  before: string[]
  after: string[]
}

// smallest size a dragged border leaves to a chart (columns / rows)
const BORDER_MIN_SIZE = 2

function getStart(item: GridItem, vertical: boolean) {
  return vertical ? item.x : item.y
}

function getEnd(item: GridItem, vertical: boolean) {
  return vertical ? item.x + item.w : item.y + item.h
}

// do the 2 items share rows (vertical border) / columns (horizontal one)?
function overlapsAlong(a: GridItem, b: GridItem, vertical: boolean) {
  return vertical
    ? a.y < b.y + b.h && b.y < a.y + a.h
    : a.x < b.x + b.w && b.x < a.x + a.w
}

/**
 * the borders of the charts: on a line, the charts touching each other
 * across it (chained) move together, like a divider. A chart with free
 * space across the line, or on the left, right or bottom edge of the
 * screen, has a border too (it shrinks / grows alone). Not the top edge of
 * the screen: the grid packs the charts upwards
 */
export function getGridBorders(layout: GridItem[]) {
  const borders: GridBorder[] = []

  for (const vertical of [true, false]) {
    const lines = new Set<number>()

    for (const item of layout) {
      lines.add(getStart(item, vertical))
      lines.add(getEnd(item, vertical))
    }

    for (const line of lines) {
      if (!vertical && line === 0) {
        continue
      }

      const before = layout.filter(item => getEnd(item, vertical) === line)
      const after = layout.filter(item => getStart(item, vertical) === line)
      const grouped = new Set<GridItem>()

      for (const first of before.concat(after)) {
        if (grouped.has(first)) {
          continue
        }

        const group = [first]
        grouped.add(first)

        for (let index = 0; index < group.length; index++) {
          const item = group[index]
          const across = before.indexOf(item) !== -1 ? after : before

          for (const other of across) {
            if (!grouped.has(other) && overlapsAlong(item, other, vertical)) {
              grouped.add(other)
              group.push(other)
            }
          }
        }

        borders.push({
          vertical,
          line,
          start: Math.min(...group.map(item => getStart(item, !vertical))),
          end: Math.max(...group.map(item => getEnd(item, !vertical))),
          before: group
            .filter(item => before.indexOf(item) !== -1)
            .map(item => item.i),
          after: group
            .filter(item => after.indexOf(item) !== -1)
            .map(item => item.i)
        })
      }
    }
  }

  return borders
}

/**
 * how far the border can go: the charts that shrink keep 2 columns / rows,
 * the ones that grow stop at the next chart
 */
export function getGridBorderLimits(layout: GridItem[], border: GridBorder) {
  const { vertical, line } = border
  const others = layout.filter(
    item =>
      border.before.indexOf(item.i) === -1 &&
      border.after.indexOf(item.i) === -1
  )
  // (as many rows as columns, see Panes.vue max-rows)
  let min = 0
  let max = GRID_COLS

  for (const item of layout) {
    const start = getStart(item, vertical)
    const end = getEnd(item, vertical)
    const minSize = Math.min(BORDER_MIN_SIZE, end - start)

    if (border.before.indexOf(item.i) !== -1) {
      min = Math.max(min, start + minSize)

      for (const other of others) {
        if (
          getStart(other, vertical) >= line &&
          overlapsAlong(item, other, vertical)
        ) {
          max = Math.min(max, getStart(other, vertical))
        }
      }
    } else if (border.after.indexOf(item.i) !== -1) {
      max = Math.min(max, end - minSize)

      for (const other of others) {
        if (
          getEnd(other, vertical) <= line &&
          overlapsAlong(item, other, vertical)
        ) {
          min = Math.max(min, getEnd(other, vertical))
        }
      }
    }
  }

  return {
    min: Math.min(min, line),
    max: Math.max(max, line)
  }
}

/**
 * the layout with the border on that line (new items for the charts it
 * resizes)
 */
export function moveGridBorder(
  layout: GridItem[],
  border: GridBorder,
  line: number
) {
  return layout.map(item => {
    if (border.before.indexOf(item.i) !== -1) {
      return border.vertical
        ? { ...item, w: line - item.x }
        : { ...item, h: line - item.y }
    }

    if (border.after.indexOf(item.i) !== -1) {
      return border.vertical
        ? { ...item, x: line, w: item.x + item.w - line }
        : { ...item, y: line, h: item.y + item.h - line }
    }

    return item
  })
}

export async function findOrCreateSpace(
  layout: GridItem[],
  originalItem?: GridItem
): Promise<GridSpace> {
  const grid = initializeGrid(layout)

  let space: GridSpace

  if (originalItem && originalItem.w && originalItem.h) {
    space = findAvailableSpace(grid, originalItem.w, originalItem.h)
  }

  if (!space) {
    space = findLargestAvailableSpace(grid)
  }

  if (!space) {
    space = await adjustDimensionsOrRearrange(grid, layout)
  }

  if (!space) {
    throw new Error('no space available')
  }

  return space
}

export function findAvailableSpace(
  grid: GridAvailability,
  w: number,
  h: number
) {
  const GRID_ROWS = grid.length
  const GRID_COLS = grid[0].length

  for (let row = 0; row <= GRID_ROWS - h; row++) {
    for (let col = 0; col <= GRID_COLS - w; col++) {
      if (isSpaceAvailable(grid, col, row, w, h)) {
        return { x: col, y: row, w: w, h: h }
      }
    }
  }

  // No suitable space found
  return null
}

export function isSpaceAvailable(
  grid: GridAvailability,
  startX: number,
  startY: number,
  w: number,
  h: number
) {
  for (let row = startY; row < startY + h; row++) {
    for (let col = startX; col < startX + w; col++) {
      if (grid[row][col]) {
        // Occupied space found, this spot won't work
        return false
      }
    }
  }
  return true // Suitable space found
}

export function findLargestAvailableSpace(grid) {
  let largestSpace = { w: 0, h: 0, x: -1, y: -1 }

  const GRID_ROWS = grid.length
  const GRID_COLS = grid[0].length

  for (let row = 0; row < GRID_ROWS; row++) {
    for (let col = 0; col < GRID_COLS; col++) {
      if (!grid[row][col]) {
        // If the cell is unoccupied
        const space = calculateSpaceFromCell(grid, col, row)
        if (space.area > largestSpace.w * largestSpace.h) {
          largestSpace = {
            w: space.w,
            h: space.h,
            x: col,
            y: row
          }
        }
      }
    }
  }

  if (largestSpace.x < 0 || largestSpace.y < 0) {
    return null
  }

  return largestSpace
}

function calculateSpaceFromCell(
  grid: GridAvailability,
  startX: number,
  startY: number
) {
  const GRID_ROWS = grid.length
  const GRID_COLS = grid[0].length

  let w = 0
  let h = 0

  // Find the maximum w
  for (let col = startX; col < GRID_COLS && !grid[startY][col]; col++) {
    w++
  }

  // Find the maximum h for this w
  outer: for (let row = startY; row < GRID_ROWS; row++) {
    for (let col = startX; col < startX + w; col++) {
      if (grid[row][col]) {
        break outer
      }
    }
    h++
  }

  return { w: w, h: h, area: w * h }
}

export async function adjustDimensionsOrRearrange(
  grid: GridAvailability,
  layout: GridItem[]
) {
  // If adjusting dimensions is not feasible, resize the largest existing item
  const newlyCreatedSpace = await resizeLargestItem(layout)
  if (newlyCreatedSpace) {
    // Update the layout state
    grid = initializeGrid(layout) // Reinitialize the grid with the updated layout

    // After resizing, find space for the new item again
    const space = findAvailableSpace(
      grid,
      newlyCreatedSpace.w,
      newlyCreatedSpace.h
    )
    if (space) {
      return space
    }
  }

  // If no space is found even after resizing the largest widget
  return null
}

function findLargestItem(layout: GridItem[]): GridItem | null {
  let largestItem = null
  let maxArea = 0

  layout.forEach(widget => {
    const area = widget.w * widget.h
    if (area > maxArea) {
      maxArea = area
      largestItem = widget
    }
  })

  return largestItem
}

function adjustWidth(largestItem: GridItem) {
  // Halve the w of the largest widget
  // Ensure that the new w is at least 1 grid unit
  return Math.max(1, Math.floor(largestItem.w / 2))
}

function adjustHeight(largestItem: GridItem) {
  // Halve the h of the largest widget
  // Ensure that the new h is at least 1 grid unit
  return Math.max(1, Math.floor(largestItem.h / 2))
}

async function resizeLargestItem(layout: GridItem[]) {
  const largestItem = findLargestItem(layout)

  if (largestItem) {
    const createdSpace = {
      w: largestItem.w,
      h: largestItem.h
    }

    if (largestItem.w > largestItem.h) {
      // Decrease w
      createdSpace.w = adjustWidth(largestItem)
      largestItem.w = largestItem.w - createdSpace.w
    } else {
      // Decrease h
      createdSpace.h = adjustHeight(largestItem)
      largestItem.h = largestItem.h - createdSpace.h
    }

    // Update the layout with the resized widget
    store.commit('panes/UPDATE_LAYOUT', layout)
    forceResizeItem(largestItem)

    await sleep(250)

    return createdSpace
  }

  // Return null if no largest widget is found or if it can't be resized
  return null
}
