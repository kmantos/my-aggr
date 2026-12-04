<template>
  <div
    id="menu"
    class="menu"
    :class="{
      '-idle': idle && !menuOpened,
      '-waking': waking,
      '-top': $store.state.settings.chartHeaderAtBottom
    }"
  >
    <div class="action-bar" @click.capture="releaseTooltips">
      <button
        type="button"
        class="action-bar__item -label"
        title="Add a pane"
        v-tippy="{ placement: 'top', touch: false }"
        @click="$refs.panesDropdown.toggle($event.currentTarget)"
      >
        <i class="icon-plus"></i>
        <span>Pane</span>
      </button>
      <dropdown
        ref="panesDropdown"
        @opened="menuOpened = true"
        @closed="menuOpened = false"
      >
        <button
          class="dropdown-item dropdown-item--space-between"
          @click="addPane('chart')"
        >
          <span class="mr4">Chart</span>
          <i class="icon-plus" />
        </button>
        <button
          class="dropdown-item dropdown-item--space-between"
          @click="addPane('trades-lite')"
        >
          <span class="mr4">Trade</span>
          <i class="icon-plus" />
        </button>
      </dropdown>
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
import { Component, Vue } from 'vue-property-decorator'
import SettingsDialog from './settings/SettingsDialog.vue'

@Component({
  name: 'Menu'
})
export default class Menu extends Vue {
  isFullscreen = false

  // the button hides after 5s without mouse / touch activity
  idle = false
  menuOpened = false
  private idleTimeout: number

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

    this.wakeUp()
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

    clearTimeout(this.idleTimeout)

    this.idleTimeout = window.setTimeout(() => {
      this.idle = true
      this.releaseTooltips()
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

  handleFullScreenChange() {
    if (
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement
    ) {
      this.isFullscreen = true
    } else {
      this.isFullscreen = false
    }
  }

  addPane(type: PaneType) {
    this.$store.dispatch('panes/addPane', { type })
  }
}
</script>

<style lang="scss">
// floating action bar (bottom right), fades out after 5s without activity
.menu {
  position: fixed;
  bottom: 1.25rem;
  right: 1.25rem;
  z-index: 10;

  // "Chart header at the bottom": the charts' header buttons are at the
  // bottom right, the bar goes top left (only candles there)
  &.-top {
    top: 1.25rem;
    left: 1.25rem;
    bottom: auto;
    right: auto;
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
