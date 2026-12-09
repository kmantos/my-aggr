<template>
  <!-- layout unlocked: the borders between the price scales of the chart
  (ex: candles / volume) drag like the borders between charts -->
  <div
    ref="area"
    class="chart-scale-edges"
    :style="{
      left: axis.left + 'px',
      right: axis.right + 'px',
      top: top,
      bottom: bottom
    }"
  >
    <div
      v-for="edge of edges"
      :key="edge.key"
      class="chart-scale-edges__zone"
      :class="edgeClasses(edge)"
      :style="{ top: edge.position * 100 + '%' }"
      @pointerenter="hovered = edge.key"
      @pointerleave="hovered = null"
      @pointerdown="startDrag($event, edge)"
    ></div>
    <div
      v-if="activeEdge"
      class="chart-scale-edges__line"
      :class="[edgeClasses(activeEdge), { '-visible': !!hovered || !!dragged }]"
      :style="{ top: activeEdge.position * 100 + '%' }"
    ></div>
    <div v-if="dragged" class="chart-scale-edges__size">
      {{ sizeLabel }}
    </div>
  </div>
</template>

<script lang="ts">
import { getStatsRowEm } from '@/utils/statsRow'
import { Component, Prop, Vue } from 'vue-property-decorator'

import { ChartPaneState, PriceScaleSettings } from '@/store/panesSettings/chart'

interface ScaleEdgeMember {
  id: string
  side: 'top' | 'bottom'
}

interface ScaleEdge {
  key: string
  // from the top of the area (0) to its bottom (1)
  position: number
  members: ScaleEdgeMember[]
}

// a scale can't get thinner than this (share of the area)
const MIN_SIZE = 0.05

@Component({
  name: 'ChartScaleEdges'
})
export default class ScaleEdges extends Vue {
  @Prop({ required: true }) readonly paneId: string
  @Prop({ required: true }) readonly axis: {
    left: number
    right: number
    time: number
  }

  hovered: string = null
  dragged: ScaleEdge = null

  private dragFrame: number
  private pendingPosition: number = null

  // same area as the drag mode (Layout.vue) and chart.ts toChartMargins
  get bottom() {
    const settings = this.$store.state.settings

    if (!settings.chartHeaderAtBottom) {
      return this.axis.time + 'px'
    }

    const header = 1.375 * (settings.largeHeaders ? 1.5 : 1) + getStatsRowEm()

    return `calc(${this.axis.time}px + ${header}em)`
  }

  // under the header, and its stats row ("Bigger chart headers")
  get top() {
    const settings = this.$store.state.settings
    const header = settings.chartHeaderAtBottom
      ? 0
      : 1.375 * (settings.largeHeaders ? 1.5 : 1) + getStatsRowEm()

    return header + 'em'
  }

  // the price scales used by the chart's indicators
  get priceScales(): { [id: string]: PriceScaleSettings } {
    const state = this.$store.state[this.paneId] as ChartPaneState
    const scales = {}

    for (const indicatorId in state.indicators) {
      const id = state.indicators[indicatorId].options.priceScaleId

      if (id && state.priceScales[id] && !scales[id]) {
        scales[id] = state.priceScales[id]
      }
    }

    return scales
  }

  // one edge per border line, shared by the scales touching it (ex: the
  // bottom of the candles and the top of the volume), the area's own top
  // and bottom too (a scale taking it all, 100%)
  get edges(): ScaleEdge[] {
    const edges: ScaleEdge[] = []

    for (const id in this.priceScales) {
      const margins = this.priceScales[id].scaleMargins

      if (!margins) {
        continue
      }

      for (const side of ['top', 'bottom'] as const) {
        const position = side === 'top' ? margins.top : 1 - margins.bottom

        // nearly touching (ex: candles end at 74%, volume starts at 75%);
        // not both sides of one scale (squeezed to 0%: they come apart)
        const shared = edges.find(
          edge =>
            Math.abs(edge.position - position) <= 0.02 &&
            !edge.members.some(member => member.id === id)
        )

        if (shared) {
          shared.members.push({ id, side })
        } else {
          edges.push({
            key: id + ':' + side,
            position,
            members: [{ id, side }]
          })
        }
      }
    }

    // a scale squeezed below the minimum size can't move its lone border
    return edges.filter(edge => {
      const limits = this.getLimits(edge)
      return limits.max - limits.min > 0.001
    })
  }

  get activeEdge() {
    if (this.dragged) {
      return this.edges.find(edge => edge.key === this.dragged.key) || null
    }

    return this.edges.find(edge => edge.key === this.hovered) || null
  }

  // size of the dragged scale(s), from top to bottom
  get sizeLabel() {
    const edge = this.activeEdge

    if (!edge) {
      return ''
    }

    return edge.members
      .map(member => this.priceScales[member.id].scaleMargins)
      .map(margins => ({
        top: margins.top,
        size: Math.round((1 - margins.top - margins.bottom) * 100)
      }))
      .sort((a, b) => a.top - b.top)
      .map(scale => scale.size + '%')
      .join(' · ')
  }

  // the edge can move between the other borders of its scales
  // at the very top / bottom of the area: grab zone and line kept inside
  edgeClasses(edge: ScaleEdge) {
    return {
      '-start': edge.position <= 0.01,
      '-end': edge.position >= 0.99
    }
  }

  getLimits(edge: ScaleEdge) {
    let min = 0
    let max = 1

    for (const member of edge.members) {
      const margins = this.priceScales[member.id].scaleMargins

      if (member.side === 'top') {
        max = Math.min(max, 1 - margins.bottom - MIN_SIZE)
      } else {
        min = Math.max(min, margins.top + MIN_SIZE)
      }
    }

    return { min: Math.max(0, min), max: Math.min(1, max) }
  }

  startDrag(event: PointerEvent, edge: ScaleEdge) {
    if (event.button > 0) {
      return
    }

    event.preventDefault()
    event.stopPropagation()

    const target = event.currentTarget as HTMLElement

    try {
      target.setPointerCapture(event.pointerId)
    } catch (error) {
      // not supported: the window listeners below still follow it
    }

    this.dragged = edge
    document.documentElement.classList.add('-resizing-rows')

    const area = (this.$refs.area as HTMLElement).getBoundingClientRect()
    const limits = this.getLimits(edge)

    const move = (moveEvent: PointerEvent) => {
      const position = (moveEvent.clientY - area.top) / area.height

      this.pendingPosition = Math.max(
        limits.min,
        Math.min(limits.max, Math.round(position * 100) / 100)
      )

      if (!this.dragFrame) {
        this.dragFrame = requestAnimationFrame(() => {
          this.dragFrame = null
          this.applyPosition(edge, this.pendingPosition)
        })
      }
    }

    const release = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)

      if (this.dragFrame) {
        cancelAnimationFrame(this.dragFrame)
        this.dragFrame = null

        if (this.pendingPosition !== null) {
          this.applyPosition(edge, this.pendingPosition)
        }
      }

      this.pendingPosition = null
      this.dragged = null
      document.documentElement.classList.remove('-resizing-rows')
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
  }

  // saved at once (the workspace syncs on each change)
  applyPosition(edge: ScaleEdge, position: number) {
    position = Math.round(position * 100) / 100

    for (const member of edge.members) {
      const priceScale = this.priceScales[member.id]
      const scaleMargins = { ...priceScale.scaleMargins }

      if (member.side === 'top') {
        scaleMargins.top = position
      } else {
        scaleMargins.bottom = Math.round((1 - position) * 100) / 100
      }

      if (
        scaleMargins.top === priceScale.scaleMargins.top &&
        scaleMargins.bottom === priceScale.scaleMargins.bottom
      ) {
        continue
      }

      this.$store.commit(this.paneId + '/SET_PRICE_SCALE', {
        id: member.id,
        priceScale: { ...priceScale, scaleMargins }
      })
    }

    this.dragged = { ...edge, position }
  }

  beforeDestroy() {
    if (this.dragFrame) {
      cancelAnimationFrame(this.dragFrame)
    }

    document.documentElement.classList.remove('-resizing-rows')
  }
}
</script>

<style lang="scss">
.chart-scale-edges {
  position: absolute;
  // same area as the drag mode (Layout.vue): under the pane header
  top: 1.375em;
  z-index: 3;
  pointer-events: none;

  #app.-large-headers & {
    top: 2.0625em;
  }

  #app.-chart-footer &,
  #app.-chart-footer.-large-headers & {
    top: 0;
  }

  &__zone {
    position: absolute;
    left: 0;
    right: 0;
    height: 16px;
    margin-top: -8px;
    cursor: row-resize;
    pointer-events: auto;
    touch-action: none;

    @media (pointer: coarse) {
      height: 24px;
      margin-top: -12px;
    }

    &.-start {
      margin-top: 0;
    }

    &.-end {
      margin-top: -16px;

      @media (pointer: coarse) {
        margin-top: -24px;
      }
    }
  }

  // the hovered / dragged border, teal (like the borders between charts)
  &__line {
    position: absolute;
    left: 0;
    right: 0;
    height: 3px;
    margin-top: -1.5px;
    border-radius: 2px;
    background-color: var(--theme-accent-base);
    box-shadow: 0 0 0.5rem var(--theme-accent-base);
    opacity: 0;
    transition: opacity 0.2s ease-out;

    &.-start {
      margin-top: 0;
    }

    &.-end {
      margin-top: -3px;
    }

    &.-visible {
      opacity: 1;
      transition-delay: 0.06s;
    }
  }

  // size of the dragged scale, in the middle
  &__size {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    padding: 0.375rem 0.75rem;
    border-radius: var(--radius-lg);
    background-color: var(--theme-background-o75);
    backdrop-filter: var(--glass);
    box-shadow: var(--shadow-soft);
    font-family: var(--font-numbers);
    font-size: 1.5rem;
    font-weight: 600;
    color: var(--theme-color-base);
  }
}
</style>
