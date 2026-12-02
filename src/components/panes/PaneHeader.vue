<template>
  <div
    class="pane-header hide-scrollbar d-flex"
    :class="[split && 'pane-header--split']"
  >
    <div
      v-if="showName && name"
      class="btn -cases pane-header__highlight pane-header__name"
      :class="{ '-clickable': settings }"
      title="Change markets"
      @click="openSettings('sources')"
    >
      <img v-if="coinIcon" :src="coinIcon" class="pane-header__logo" alt="" />
      <slot name="title">{{ name }}</slot>
    </div>
    <slot>
      <hr />
    </slot>
    <btn
      v-if="settings"
      type="button"
      @click="openSettings()"
      class="pane-overlay -text pane-header__settings pane-header__highlight"
      title="Settings"
      :loading="isLoading"
    >
      <i class="icon-cog"></i>
    </btn>
  </div>
</template>

<script lang="ts">
import Vue from 'vue'
import Component from 'vue-class-component'

import Btn from '@/components/framework/Btn.vue'
import dialogService from '@/services/dialogService'
import { Prop } from 'vue-property-decorator'
import { getCoinIcon } from '@/utils/coinIcons'

/**
 * pane top bar: name, pane specific controls (default slot) and the
 * settings button (everything else lives in the pane settings dialog)
 */
@Component({
  name: 'PaneHeader',
  components: {
    Btn
  }
})
export default class PaneHeader extends Vue {
  isLoading = false
  @Prop(String) readonly paneId: string
  @Prop({ default: null }) readonly settings?: () => Promise<any>
  @Prop({ default: true }) readonly showName: boolean
  @Prop({ default: true }) readonly split: boolean

  get markets(): string[] {
    return this.$store.state.panes.panes[this.paneId].markets || []
  }

  get coinIcon() {
    const market = this.$store.state.panes.marketsListeners[this.markets[0]]

    return market && market.base ? getCoinIcon(market.base) : null
  }

  get type() {
    return this.$store.state.panes.panes[this.paneId].type
  }

  get name() {
    const name = this.$store.state.panes.panes[this.paneId].name
    const market =
      this.$store.state.panes.marketsListeners[
        this.$store.state.panes.panes[this.paneId].markets[0]
      ]

    if (name) {
      return name.trim()
    } else if (market) {
      return market.local
    } else {
      return this.type
    }
  }

  // tab: open the settings on that tab (the pane name opens "sources")
  async openSettings(tab?: string) {
    if (!this.settings) {
      return
    }

    this.isLoading = true
    dialogService.open((await this.settings()).default, {
      paneId: this.paneId,
      initialTab: tab
    })
    this.isLoading = false
  }
}
</script>
