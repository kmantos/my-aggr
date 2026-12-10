<template>
  <transition-height name="slide-notice" tag="div" class="notices" width-auto>
    <div
      v-for="notice in notices"
      :key="notice.id"
      class="notice"
      :class="'-' + notice.type"
    >
      <!-- price alert: bell, coin, price, close button (stays until closed);
      a click anywhere else opens the chart's Alerts tab -->
      <div
        v-if="notice.alert"
        class="notice__wrapper notice-alert"
        :class="{ '-draining': notice.alert.drainDuration }"
        :style="drainStyle(notice)"
        title="Open the alerts"
        @click="openAlerts(notice.alert.market)"
      >
        <svg
          class="notice-alert__bell"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        <span class="notice-alert__market">{{ notice.alert.market }}</span>
        <span class="notice-alert__price">
          {{ notice.alert.above ? '▲' : '▼' }} {{ notice.alert.price }}
        </span>
        <button
          v-if="typeof notice.alert.value === 'number'"
          type="button"
          class="notice-alert__close -reactivate"
          title="Reactivate"
          @click.stop="reactivateAlert(notice)"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M3 12a9 9 0 1 0 2.64-6.36L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>
        <button
          type="button"
          class="notice-alert__close"
          title="Dismiss"
          @click.stop="dismissAlert(notice)"
        >
          <i class="icon-cross"></i>
        </button>
      </div>
      <div v-else class="notice__wrapper" @click="onClick(notice)">
        <i v-if="notice.icon" class="notice__icon" :class="notice.icon"></i>
        <div
          v-if="!notice.html"
          v-text="notice.title"
          class="notice__title"
        ></div>
        <div v-else v-html="notice.title" class="notice__title"></div>
      </div>
    </div>
  </transition-height>
</template>

<script lang="ts">
import { Notice } from '@/store/app'
import { Component, Vue } from 'vue-property-decorator'
import TransitionHeight from './TransitionHeight.vue'
import dialogService from '@/services/dialogService'
import alertService from '@/services/alertService'

@Component({
  components: { TransitionHeight },
  name: 'Notices'
})
export default class Notices extends Vue {
  get notices(): Notice[] {
    return this.$store.state.app.notices
  }

  // the chart showing that coin (its first market), else one listening to it
  findChartPane(market: string) {
    const panes = this.$store.state.panes.panes
    const listeners = this.$store.state.panes.marketsListeners
    const charts = Object.keys(panes).filter(id => panes[id].type === 'chart')
    const local = (id: string) =>
      panes[id].markets.map(m => listeners[m] && listeners[m].local)

    return (
      charts.find(id => local(id)[0] === market) ||
      charts.find(id => local(id).indexOf(market) !== -1) ||
      null
    )
  }

  async openAlerts(market: string) {
    const paneId = this.findChartPane(market)

    if (!paneId) {
      return
    }

    dialogService.open(
      (await import('@/components/chart/ChartDialog.vue')).default,
      { paneId, initialTab: 'alerts' }
    )
  }

  // back on (like the Reactivate button of the Alerts tab), toast closed
  async reactivateAlert(notice) {
    const { market, value } = notice.alert
    const alerts = alertService.alerts[market] || []
    const alert = alerts.find(a => a.price === value)

    if (alert) {
      await alertService.reactivateAlert(alert)
    }

    this.$store.dispatch('app/hideNotice', notice.id)
  }

  // teal draining from right to left: started at the hit (negative delay
  // when shown later)
  drainStyle(notice) {
    const { drainStart, drainDuration } = notice.alert

    if (!drainDuration) {
      return null
    }

    return {
      animationDuration: drainDuration + 'ms',
      animationDelay: -(Date.now() - drainStart) + 'ms'
    }
  }

  // toast closed: the alert's line on the chart shatters now
  dismissAlert(notice) {
    const { market, value } = notice.alert

    if (typeof value === 'number') {
      alertService.dismissHit(market, value)
    }

    this.$store.dispatch('app/hideNotice', notice.id)
  }

  onClick(notice) {
    if (typeof notice.action === 'function') {
      const result = notice.action()

      if (result === false) {
        return
      }
    }

    this.$store.dispatch('app/hideNotice', notice.id)
  }
}
</script>
