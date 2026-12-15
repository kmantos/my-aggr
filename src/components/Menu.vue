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
        class="action-bar__item"
        :title="isFullscreen ? 'Exit fullscreen' : 'Fullscreen'"
        v-tippy="{ placement: 'top', touch: false }"
        @click="toggleFullscreen"
      >
        <!-- corners out: fullscreen, corners in: exit fullscreen -->
        <i class="action-bar__icon">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              v-if="isFullscreen"
              d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"
            />
            <path v-else d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
          </svg>
        </i>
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
    <transition name="fullscreen-hint">
      <div v-if="fullscreenArmed" class="fullscreen-hint">
        <span class="fullscreen-hint__pill">Tap for full screen</span>
      </div>
    </transition>
  </div>
</template>

<script lang="ts">
import dialogService from '@/services/dialogService'
import { Component, Vue, Watch } from 'vue-property-decorator'
import SettingsDialog from './settings/SettingsDialog.vue'

@Component({
  name: 'Menu'
})
export default class Menu extends Vue {
  isFullscreen = false

  // the button hides after 5s without mouse / touch activity
  idle = false
  private idleTimeout: number
  private calmTimeout: number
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

  // "Car mode", not fullscreen, 10s without a touch: the next tap goes
  // fullscreen (browsers only allow it right after a tap)
  fullscreenArmed = false
  // left fullscreen on purpose: not asked again until the next app load (or
  // car mode turned off and on)
  fullscreenDeclined = false
  private carTimeout: number

  get carMode() {
    return !!this.$store.state.settings.largeHeaders
  }

  @Watch('isFullscreen')
  onFullscreenChange(value: boolean) {
    this.$store.commit('app/SET_FULLSCREEN', value)
  }

  @Watch('carMode')
  onCarModeChange() {
    this.fullscreenArmed = false
    this.fullscreenDeclined = false
    this.waitForCarFullscreen()
  }

  waitForCarFullscreen() {
    clearTimeout(this.carTimeout)

    if (
      !this.carMode ||
      this.isFullscreen ||
      this.fullscreenArmed ||
      this.fullscreenDeclined
    ) {
      return
    }

    this.carTimeout = window.setTimeout(() => {
      if (this.carMode && !this.isFullscreen) {
        this.fullscreenArmed = true
      }
    }, 10000)
  }

  // in the tap itself (a mouse press, the lift of a finger): the only
  // moments the browser allows fullscreen
  enterArmedFullscreen() {
    if (!this.fullscreenArmed) {
      return
    }

    this.fullscreenArmed = false

    if (!this.isFullscreen) {
      this.toggleFullscreen()
    }
  }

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
    clearTimeout(this.carTimeout)
    this.setCalm(false)

    if (this.barObserver) {
      this.barObserver.disconnect()
    }
  }

  onPress(event: PointerEvent) {
    this.pressing = true

    if (event.pointerType === 'mouse') {
      this.enterArmedFullscreen()
    }

    this.wakeUp()
  }

  onRelease(event: PointerEvent) {
    this.pressing = false

    if (event.type === 'pointerup' && event.pointerType !== 'mouse') {
      this.enterArmedFullscreen()
    }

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
    this.waitForCarFullscreen()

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
      this.fullscreenDeclined = true
    } else {
      // refused (no tap): handleFullScreenChange never comes
      Promise.resolve(body.requestFullscreen()).catch(() => {
        this.isFullscreen = false
        this.waitForCarFullscreen()
      })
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
  // once the header faded out, the chart (and its indicators) takes its space
  setCalm(calm: boolean) {
    document.documentElement.classList.toggle('-calm', calm)

    if (this.$store.state.app.calm !== calm) {
      this.$store.commit('app/SET_CALM', calm)
    }

    clearTimeout(this.calmTimeout)

    if (calm) {
      this.calmTimeout = window.setTimeout(
        () => this.setHeaderHidden(true),
        600
      )
    } else {
      this.setHeaderHidden(false)
    }
  }

  setHeaderHidden(hidden: boolean) {
    document.documentElement.classList.toggle('-header-hidden', hidden)

    if (this.$store.state.app.headerHidden !== hidden) {
      this.$store.commit('app/SET_HEADER_HIDDEN', hidden)
    }
  }

  handleFullScreenChange() {
    if (
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement
    ) {
      this.isFullscreen = true
      this.fullscreenArmed = false
    } else {
      // left (button, Esc, back gesture)
      if (this.isFullscreen) {
        this.fullscreenDeclined = true
      }

      this.isFullscreen = false
    }

    this.wakeUp()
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

  // indicators' price labels and the high / low ones dimmed with their
  // series (chart.ts dimIndicators); the live price and alerts stay bright
  .chart-price-label.-indicator,
  .chart-price-label.-high-low {
    opacity: 0.3;
  }

  // faded out: over the chart instead of above it (the chart grows into it)
  &.-header-hidden .pane-chart > .pane-header {
    position: absolute;
    top: 0;
  }

  &.-header-hidden #app.-chart-footer .pane-chart > .pane-header {
    top: auto;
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

  // "Car mode" (header at the bottom): the charts' header buttons are at the bottom
  // right, the bar goes top right
  &.-top {
    top: 1.25rem;
    bottom: auto;
  }

  // "Car mode" (header at the bottom): 10% of the screen lower
  #app.-large-headers &.-top {
    top: calc(1.25rem + 10vh);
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

// "Car mode": the next tap goes fullscreen (see waitForCarFullscreen), in
// the middle of the screen, muted teal, pulsing
.fullscreen-hint {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 11;
  transform: translate(-50%, -50%);
  pointer-events: none;

  &__pill {
    display: block;
    padding: 0.75em 1.5em;
    // like the price labels on the axis
    border-radius: 3px;
    background-color: color-mix(
      in srgb,
      var(--theme-accent-base) 35%,
      var(--theme-background-base)
    );
    border: 1px solid
      color-mix(in srgb, var(--theme-accent-base) 55%, transparent);
    color: var(--theme-color-base);
    font-size: 1.25rem;
    font-weight: 600;
    white-space: nowrap;
    animation: fullscreen-hint-pulse 2s ease-in-out infinite;

    #app.-large-headers & {
      font-size: 1.75rem;
    }

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  }
}

// breathes, a ring going out of it
@keyframes fullscreen-hint-pulse {
  0% {
    transform: scale(1);
    box-shadow: 0 0 0 0
      color-mix(in srgb, var(--theme-accent-base) 45%, transparent);
  }

  50% {
    transform: scale(1.05);
  }

  100% {
    transform: scale(1);
    box-shadow: 0 0 0 1.25rem
      color-mix(in srgb, var(--theme-accent-base) 0%, transparent);
  }
}

.fullscreen-hint-enter-active,
.fullscreen-hint-leave-active {
  transition: opacity 0.3s ease;
}

.fullscreen-hint-enter,
.fullscreen-hint-leave-to {
  opacity: 0;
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
    min-width: 2.75rem;
    height: 2.75rem;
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
      font-size: 1.25rem;
    }

    // drawn icons (fullscreen / exit fullscreen): sized like the font icons
    .action-bar__icon {
      display: inline-flex;

      svg {
        width: 1em;
        height: 1em;
        fill: none;
        stroke: currentColor;
        stroke-width: 2.25;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
    }

    &:hover {
      background-color: var(--theme-color-o10);
    }

    // bigger touch targets on phones / car screens
    @media (pointer: coarse) {
      min-width: 3.25rem;
      height: 3.25rem;
    }

    // "Car mode": bigger still
    #app.-large-headers & {
      min-width: 5rem;
      height: 5rem;

      i {
        font-size: 2.25rem;
      }
    }
  }
}
</style>
