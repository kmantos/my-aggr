<template>
  <div
    id="menu"
    class="menu"
    :class="{
      '-idle': idle,
      '-waking': waking,
      '-top': $store.state.settings.chartHeaderAtBottom
    }"
  >
    <div ref="bar" class="action-bar" @click.capture="releaseTooltips">
      <button
        type="button"
        class="action-bar__item -label"
        :class="{ '-full': isFull }"
        title="Add a chart"
        v-tippy="{ placement: 'top', touch: false }"
        @click="addChart"
      >
        <i class="icon-plus"></i>
        <span>Chart</span>
      </button>
      <button
        type="button"
        class="action-bar__item"
        :title="isFullscreen ? 'Exit fullscreen' : 'Fullscreen'"
        v-tippy="{ placement: 'top', touch: false }"
        @click="toggleFullscreen"
      >
        <i class="icon-enlarge"></i>
      </button>
      <button
        type="button"
        class="action-bar__item"
        title="Settings"
        v-tippy="{ placement: 'top', touch: false }"
        @click="showSettings"
      >
        <i class="icon-cog"></i>
      </button>
    </div>
  </div>
</template>

<script lang="ts">
import dialogService from '@/services/dialogService'
import { PaneType } from '@/store/panes'
import { getMaxCharts } from '@/utils/constants'
import { Component, Vue } from 'vue-property-decorator'
import SettingsDialog from './settings/SettingsDialog.vue'

@Component({
  name: 'Menu'
})
export default class Menu extends Vue {
  isFullscreen = false

  // the button hides after 5s without mouse / touch activity
  idle = false
  private idleTimeout: number
  // the space the bar takes from the right and its bottom edge: with the
  // header at the bottom (bar at the top right), the candle info and trades
  // stream of the chart under the bar keep clear of it
  // (--action-bar-inset-right / --action-bar-bottom)
  private barObserver: ResizeObserver

  // a hidden bar shows up on any activity, but the tap that wakes it must not
  // land on it (ex: the chart cog under the settings cog on car screens): its
  // buttons take taps once that tap is over
  waking = false
  private pressing = false
  private wakingTimeout: number

  mounted() {
    document.addEventListener(
      'webkitfullscreenchange',
      this.handleFullScreenChange
    )
    document.addEventListener('fullscreenchange', this.handleFullScreenChange)

    for (const event of ['mousemove', 'touchstart', 'keydown']) {
      document.addEventListener(event, this.wakeUp, { passive: true })
    }

    document.addEventListener('pointerdown', this.onPress, true)
    document.addEventListener('pointerup', this.onRelease, true)
    document.addEventListener('pointercancel', this.onRelease, true)

    if (typeof ResizeObserver !== 'undefined') {
      this.barObserver = new ResizeObserver(this.updateBarEdge)
      this.barObserver.observe(this.$refs.bar as HTMLElement)
    }

    this.wakeUp()
  }

  updated() {
    this.updateBarEdge()
  }

  updateBarEdge() {
    const bar = this.$refs.bar as HTMLElement

    if (bar) {
      const rect = bar.getBoundingClientRect()
      const style = document.documentElement.style
      const inset = document.documentElement.clientWidth - rect.left

      style.setProperty('--action-bar-inset-right', Math.ceil(inset) + 'px')
      style.setProperty('--action-bar-bottom', Math.ceil(rect.bottom) + 'px')
    }
  }

  beforeDestroy() {
    for (const event of ['mousemove', 'touchstart', 'keydown']) {
      document.removeEventListener(event, this.wakeUp)
    }

    document.removeEventListener('pointerdown', this.onPress, true)
    document.removeEventListener('pointerup', this.onRelease, true)
    document.removeEventListener('pointercancel', this.onRelease, true)

    clearTimeout(this.idleTimeout)
    clearTimeout(this.wakingTimeout)
    this.setCalm(false)

    if (this.barObserver) {
      this.barObserver.disconnect()
    }
  }

  onPress() {
    this.pressing = true
    this.wakeUp()
  }

  onRelease() {
    this.pressing = false

    if (this.waking) {
      this.endWaking()
    }
  }

  // the click of a tap comes right after the finger is lifted
  endWaking() {
    clearTimeout(this.wakingTimeout)

    this.wakingTimeout = window.setTimeout(() => {
      if (!this.pressing) {
        this.waking = false
      }
    }, 400)
  }

  wakeUp() {
    if (this.idle) {
      this.waking = true
      this.endWaking()
    }

    this.idle = false
    this.setCalm(false)

    clearTimeout(this.idleTimeout)

    this.idleTimeout = window.setTimeout(() => {
      this.idle = true
      this.releaseTooltips()
      this.setCalm(this.isFullscreen && this.isSingleChart())
    }, 5000)
  }

  // a tapped button keeps the focus (and its tooltip, ex: "Exit fullscreen")
  // on phones / car screens: drop both after each tap and when the bar hides
  releaseTooltips() {
    setTimeout(() => {
      for (const button of this.$el.querySelectorAll('.action-bar__item')) {
        const tip = (button as any)._tippy

        if (tip) {
          tip.hide()
        }

        if (button === document.activeElement) {
          ;(button as HTMLElement).blur()
        }
      }
    })
  }

  showSettings() {
    dialogService.open(SettingsDialog)
  }

  async toggleFullscreen() {
    const doc = document as any
    const body = doc.body

    body.requestFullscreen =
      body.requestFullscreen ||
      body.webkitRequestFullscreen ||
      function () {
        return false
      }
    doc.cancelFullscreen =
      doc.exitFullscreen ||
      doc.webkitExitFullscreen ||
      doc.cancelFullScreen ||
      doc.webkitCancelFullScreen ||
      doc.mozCancelFullScreen ||
      function () {
        return false
      }

    if (this.isFullscreen) {
      doc.cancelFullscreen()
      this.isFullscreen = false
    } else {
      body.requestFullscreen()
      this.isFullscreen = true
    }
  }

  // one chart on screen: the only chart of the layout, or a maximized one
  isSingleChart() {
    const panes = this.$store.state.panes.panes
    const charts = Object.keys(panes).filter(id => panes[id].type === 'chart')

    return (
      charts.length === 1 ||
      !!document.querySelector('.vue-grid-item.-maximized')
    )
  }

  // fullscreen with one chart, no activity for 5s: its header fades out and
  // both axes dim (html.-calm), any move / tap brings them back
  setCalm(calm: boolean) {
    document.documentElement.classList.toggle('-calm', calm)
  }

  handleFullScreenChange() {
    if (
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement
    ) {
      this.isFullscreen = true
    } else {
      this.isFullscreen = false
    }

    this.wakeUp()
  }

  // as many charts as the screen takes (the button says why on click)
  get isFull() {
    return Object.keys(this.$store.state.panes.panes).length >= getMaxCharts()
  }

  addChart() {
    this.$store.dispatch('panes/addPane', { type: PaneType.chart })
  }
}
</script>

<style lang="scss">
// fullscreen, one chart, 5s without activity: header out, axes dimmed
.pane-header,
.tv-lightweight-charts td:first-child,
.tv-lightweight-charts td:last-child,
.tv-lightweight-charts tr:last-child td {
  transition: opacity 0.6s ease;
}

html.-calm {
  .pane-header {
    opacity: 0;
    pointer-events: none;
  }

  .tv-lightweight-charts td:first-child,
  .tv-lightweight-charts td:last-child,
  .tv-lightweight-charts tr:last-child td {
    opacity: 0.3;
  }
}

// floating action bar (bottom right), fades out after 5s without activity
.menu {
  position: fixed;
  bottom: 1.25rem;
  right: 1.25rem;
  z-index: 10;

  // "Move header to bottom": the charts' header buttons are at the bottom
  // right, the bar goes top right
  &.-top {
    top: 1.25rem;
    bottom: auto;
  }
  // only the bar takes taps (not the space around it)
  pointer-events: none;

  .action-bar {
    pointer-events: auto;
  }

  &.-idle .action-bar {
    opacity: 0;
    pointer-events: none;
  }

  &.-waking .action-bar {
    pointer-events: none;
  }
}

.action-bar {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: var(--space-1);
  border-radius: 999px;
  background-color: var(--theme-background-o75);
  backdrop-filter: var(--glass);
  border: 1px solid var(--border-soft);
  box-shadow: var(--shadow-soft);
  transition: opacity 0.3s ease-out;

  &__item {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    min-width: 2.25rem;
    height: 2.25rem;
    padding: 0 var(--space-2);
    border-radius: 999px;
    color: var(--theme-color-base);
    font-size: var(--text-md);
    font-weight: 500;
    cursor: pointer;
    transition:
      background-color 0.15s,
      color 0.15s;

    i {
      font-size: 1rem;
    }

    &.-label {
      padding: 0 var(--space-3) 0 var(--space-2);
      background-color: var(--theme-accent-base);
      color: var(--theme-accent-color);

      &:hover {
        background-color: var(--theme-accent-100);
      }

      // no room for another chart (a click says so)
      &.-full {
        opacity: 0.45;
      }
    }

    &:not(.-label):hover {
      background-color: var(--theme-color-o10);
    }

    // bigger touch targets on phones / car screens
    @media (pointer: coarse) {
      min-width: 2.75rem;
      height: 2.75rem;
    }
  }
}
</style>
