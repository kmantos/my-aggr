<template>
  <transition-height name="slide-notice" tag="div" class="notices" width-auto>
    <div
      v-for="notice in notices"
      :key="notice.id"
      class="notice"
      :class="'-' + notice.type"
    >
      <!-- price alert: bell, coin, price, close button (stays until closed) -->
      <div v-if="notice.alert" class="notice__wrapper notice-alert">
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
          type="button"
          class="notice-alert__close"
          title="Dismiss"
          @click="$store.dispatch('app/hideNotice', notice.id)"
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

@Component({
  components: { TransitionHeight },
  name: 'Notices'
})
export default class Notices extends Vue {
  get notices(): Notice[] {
    return this.$store.state.app.notices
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
