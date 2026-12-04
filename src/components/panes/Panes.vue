<template>
  <grid-layout
    ref="grid"
    :layout="layout"
    :col-num="cols"
    :max-rows="cols"
    :row-height="rowHeight"
    :margin="[0, 0]"
    :is-resizable="unlocked"
    :is-draggable="unlocked"
    :use-css-transforms="true"
    :use-style-cursor="false"
    @layout-ready="layoutReady = true"
    @layout-updated="onLayoutUpdated"
  >
    <grid-item
      v-for="gridItem in layout"
      :key="gridItem.i"
      :type="gridItem.type"
      drag-allow-from=".pane-header"
      drag-ignore-from=".-no-grab"
      :x="gridItem.x"
      :y="gridItem.y"
      :w="gridItem.w"
      :h="gridItem.h"
      :i="gridItem.i"
      :class="{
        '-edge-left': gridItem.x > 0,
        '-edge-top': gridItem.y > 0,
        '-edge-right': gridItem.x + gridItem.w < cols
      }"
      @container-resized="onContainerResized"
      @resized="onItemResized"
    >
      <component
        v-if="layoutReady"
        class="pane"
        ref="panes"
        :is="gridItem.type"
        :paneId="gridItem.i"
        @dblclick.native="onPaneDoubleClick"
        @touchstart.native.capture="onPaneTouchStart"
        @touchend.native.capture="onPaneTouchEnd"
      ></component>
    </grid-item>
  </grid-layout>
</template>

<script lang="ts">
import Vue from 'vue'
import Component from 'vue-class-component'

import VueGridLayout from 'vue-grid-layout'
import PaneMixin from '@/mixins/paneMixin'

import { GRID_COLS } from '@/utils/constants'
import { GridItem } from '@/utils/grid'
import { getSiblings } from '@/utils/helpers'

@Component({
  components: {
    GridLayout: VueGridLayout.GridLayout,
    GridItem: VueGridLayout.GridItem,
    Chart: () => import('@/components/chart/Chart.vue')
  }
})
export default class Panes extends Vue {
  rowHeight = 80
  cols = null
  layoutReady = false

  private _resizeTimeout: number
  // fixed element as tall as the visible screen (see getViewportHeight)
  private _viewportProbe: HTMLElement
  private _viewportObserver: ResizeObserver
  private _maximizedPaneId
  // double tap detection (charts take touches for panning, so phones never
  // send them a dblclick)
  private _lastTap: { time: number; x: number; y: number }
  private _touchStart: { x: number; y: number; fingers: number }
  private _lastTouchToggle = 0

  $refs!: {
    panes: PaneMixin[]
    grid: VueGridLayout.GridLayout
  }

  protected get panes() {
    return this.$store.state.panes.panes
  }

  protected get unlocked() {
    return !this.$store.state.panes.locked
  }

  protected get layout() {
    return this.$store.state.panes.layout
  }

  created() {
    this.cols = GRID_COLS

    this.updateRowHeight()
  }

  mounted() {
    window.addEventListener('resize', this.updateRowHeight)

    this._viewportProbe = document.createElement('div')
    this._viewportProbe.className = 'panes-viewport-probe'
    document.body.appendChild(this._viewportProbe)

    // some in-app browsers (car screens) change the visible height without
    // a resize event
    if (typeof ResizeObserver !== 'undefined') {
      this._viewportObserver = new ResizeObserver(() =>
        this.updateRowHeight(new Event('resize'))
      )
      this._viewportObserver.observe(this._viewportProbe)
    }

    this.updateRowHeight()
  }

  beforeDestroy() {
    window.removeEventListener('resize', this.updateRowHeight)

    if (this._viewportObserver) {
      this._viewportObserver.disconnect()
    }

    if (this._viewportProbe) {
      this._viewportProbe.remove()
    }
  }

  /**
   * visible height: the same 100dvh a maximized pane uses, window.innerHeight
   * can be wrong in some in-app browsers (car screens: the bottom of the
   * panes, time axis included, was cut off)
   */
  getViewportHeight() {
    const height =
      this._viewportProbe && this._viewportProbe.getBoundingClientRect().height

    return height > 0 ? height : window.innerHeight
  }

  /**
   * double click anywhere in a pane maximizes it, double click again restores
   * (like TradingView)
   */
  onPaneDoubleClick(event: MouseEvent) {
    // already handled as a double tap
    if (Date.now() - this._lastTouchToggle < 800) {
      return
    }

    if (this.toggleFromTarget(event.target as HTMLElement)) {
      this.toggleMaximize((event.currentTarget as HTMLElement).parentElement)
    }
  }

  onPaneTouchStart(event: TouchEvent) {
    const touch = event.touches[0]

    this._touchStart = {
      x: touch.clientX,
      y: touch.clientY,
      fingers: event.touches.length
    }
  }

  onPaneTouchEnd(event: TouchEvent) {
    const start = this._touchStart
    const touch = event.changedTouches[0]

    // a tap: one finger, (almost) no movement
    if (
      !start ||
      start.fingers > 1 ||
      event.touches.length ||
      Math.abs(touch.clientX - start.x) + Math.abs(touch.clientY - start.y) > 12
    ) {
      this._lastTap = null
      return
    }

    const now = Date.now()
    const last = this._lastTap

    if (
      last &&
      now - last.time < 350 &&
      Math.abs(touch.clientX - last.x) + Math.abs(touch.clientY - last.y) < 40
    ) {
      this._lastTap = null

      if (this.toggleFromTarget(event.target as HTMLElement)) {
        this._lastTouchToggle = now
        this.toggleMaximize((event.currentTarget as HTMLElement).parentElement)
      }

      return
    }

    this._lastTap = {
      time: now,
      x: touch.clientX,
      y: touch.clientY
    }
  }

  /**
   * should a double click / double tap on this element maximize the pane?
   */
  toggleFromTarget(target: HTMLElement) {
    // controls (buttons, inputs, menus...) and the trades stream (opens its
    // history) keep their own double click
    if (
      target.closest(
        'button, a, input, select, textarea, label, [contenteditable], .btn, .dropdown, .dialog, .trades-stream'
      )
    ) {
      return false
    }

    // chart price & time axes: double click resets the axis scale
    const cell = target.closest('.chart__container td') as HTMLTableCellElement

    if (cell) {
      const row = cell.parentElement as HTMLTableRowElement
      const isTimeAxisRow =
        !row.nextElementSibling && !!row.previousElementSibling

      if (cell.cellIndex !== 1 || isTimeAxisRow) {
        return false
      }
    }

    const selection = window.getSelection && window.getSelection()

    if (selection) {
      selection.removeAllRanges()
    }

    return true
  }

  toggleMaximize(gridItemElement: HTMLElement) {
    const isMaximized = gridItemElement.classList.toggle('-maximized')

    for (const sibling of getSiblings(gridItemElement)) {
      if (!sibling.getAttribute('type')) {
        continue
      }

      sibling.classList.remove('-maximized')
      sibling.style.display = isMaximized ? 'none' : 'block'
    }

    // untrusted resize event -> resizeMaximizedPane (see updateRowHeight)
    window.dispatchEvent(new Event('resize'))
  }

  resizeMaximizedPane() {
    let maximizedItem: HTMLElement

    if (!this._maximizedPaneId) {
      maximizedItem = document.getElementsByClassName(
        '-maximized'
      )[0] as HTMLElement
    } else {
      maximizedItem = document.getElementById(
        this._maximizedPaneId
      ).parentElement
    }

    this.$nextTick(() => {
      if (maximizedItem) {
        const maximizedPaneId = maximizedItem.children[0].id
        let width
        let height

        if (!this._maximizedPaneId) {
          width = maximizedItem.clientWidth
          height = maximizedItem.clientHeight
          this._maximizedPaneId = maximizedPaneId
        } else {
          width = parseFloat(maximizedItem.style.width)
          height = parseFloat(maximizedItem.style.height)
          this._maximizedPaneId = null
        }
        this.resizePane(maximizedPaneId, height, width)
      }
    })
  }

  resizePane(id, height, width) {
    if (!this.$refs.panes) {
      return
    }

    const pane: PaneMixin = this.$refs.panes.find(pane => pane.paneId === id)

    if (!pane) {
      return
    }

    // maximized: always its full screen size (not the grid's size of the
    // pane, e.g. when the phone's address bar shows / hides)
    if (id === this._maximizedPaneId) {
      const item = document.getElementById(id)

      if (item && item.parentElement) {
        height = item.parentElement.clientHeight
        width = item.parentElement.clientWidth
      }
    }

    if (typeof pane.onResize === 'function') {
      pane.$nextTick(() => {
        pane.onResize(width, height)
      })
    }
  }

  onItemResized(id, h, w, hPx, wPx) {
    this.resizePane(id, +hPx, +wPx)
    // this.$store.commit('panes/UPDATE_LAYOUT', this.layout)
  }

  onLayoutUpdated(gridItems: GridItem[]) {
    this.$store.commit('panes/UPDATE_LAYOUT', gridItems)
  }

  onContainerResized(id, h, w, hPx, wPx) {
    this.resizePane(id, +hPx, +wPx)
  }

  updateRowHeight(event?: Event) {
    if (event && !event.isTrusted && event.target === window) {
      this.resizeMaximizedPane()
      return
    }

    if (this._resizeTimeout) {
      clearTimeout(this._resizeTimeout)
    }

    if (event) {
      this._resizeTimeout = window.setTimeout(
        this.updateRowHeight.bind(this),
        200
      )
    } else {
      this._resizeTimeout = null

      this.rowHeight = this.getViewportHeight() / this.cols

      // the visible height changed while a pane is maximized: refit it
      if (this._maximizedPaneId) {
        this.$nextTick(() => this.resizePane(this._maximizedPaneId, 0, 0))
      }
    }
  }
}
</script>

<style lang="scss">
// see Panes.vue getViewportHeight
.panes-viewport-probe {
  position: fixed;
  top: 0;
  left: 0;
  width: 0;
  height: 100vh;
  height: 100dvh;
  visibility: hidden;
  pointer-events: none;
}
</style>
