<template>
  <div>
    <div class="settings-section">
      <label class="checkbox-control">
        <input
          type="checkbox"
          class="form-control"
          :checked="streamEnabled"
          @change="toggle('streamEnabled')"
        />
        <div></div>
        <span>Live trades stream when the chart is maximized</span>
        <i
          class="icon-info ml8"
          title="Double tap the chart: trades show up at the bottom left and fade out after the duration below (20 at most). Only listens to trades while enabled and maximized."
          v-tippy
        ></i>
      </label>
      <label class="checkbox-control mt8">
        <input
          type="checkbox"
          class="form-control"
          :disabled="!streamEnabled"
          :checked="!streamMuted"
          @change="toggle('streamMuted')"
        />
        <div></div>
        <span>Sound</span>
        <i
          class="icon-info ml8"
          title="The trades panes' sounds for the streamed trades (bigger threshold, stronger sound). Follows the general sound setting and volume."
          v-tippy
        ></i>
      </label>
      <div class="form-group mt16">
        <label>
          Duration
          <code class="text-color-base">{{ streamDuration }}s</code>
        </label>
        <slider
          class="mt8"
          :min="1"
          :max="10"
          :step="1"
          :show-completion="true"
          :disabled="!streamEnabled"
          :value="streamDuration"
          @input="setDuration"
          @reset="setDuration(4)"
        ></slider>
      </div>
    </div>
    <ToggableSection
      class="thresholds"
      id="chart-stream-trades"
      :badge="streamThresholds.length"
      :disabled="!streamEnabled || !streamShowTrades"
      card
    >
      <template #title>
        <label class="checkbox-control -small mr0" @click.stop>
          <input
            type="checkbox"
            class="form-control"
            :checked="streamShowTrades"
            @change="toggle('streamShowTrades')"
          />
          <div></div>
        </label>
        <div class="settings-section__title mb0 ml8">Trades</div>
        <span class="badge -outline ml8 mrauto">
          {{ streamThresholds.length }}
        </span>
      </template>
      <div class="form-group">
        <thresholds
          :paneId="paneId"
          :thresholds="streamThresholds"
          label="Trades"
          type="streamThresholds"
        />
      </div>
    </ToggableSection>
    <ToggableSection
      class="thresholds"
      id="chart-stream-liquidations"
      :badge="streamLiquidations.length"
      :disabled="!streamEnabled || !streamShowLiquidations"
      card
    >
      <template #title>
        <label class="checkbox-control -small mr0" @click.stop>
          <input
            type="checkbox"
            class="form-control"
            :checked="streamShowLiquidations"
            @change="toggle('streamShowLiquidations')"
          />
          <div></div>
        </label>
        <div class="settings-section__title mb0 ml8">Liquidations</div>
        <span class="badge -outline ml8 mrauto">
          {{ streamLiquidations.length }}
        </span>
      </template>
      <div class="form-group">
        <thresholds
          :paneId="paneId"
          :thresholds="streamLiquidations"
          label="Liquidations"
          type="streamLiquidations"
        />
      </div>
    </ToggableSection>
  </div>
</template>

<script lang="ts">
import { Component, Prop, Vue } from 'vue-property-decorator'
import Thresholds from '@/components/settings/Thresholds.vue'
import ToggableSection from '@/components/framework/ToggableSection.vue'
import Slider from '@/components/framework/picker/Slider.vue'
import { ChartPaneState } from '@/store/panesSettings/chart'

/**
 * chart settings > Stream: the live trades shown over the maximized chart
 * (on / off, trades and liquidations thresholds)
 */
@Component({
  name: 'ChartStreamSettings',
  components: { Thresholds, ToggableSection, Slider }
})
export default class ChartStreamSettings extends Vue {
  @Prop({ required: true }) readonly paneId: string

  get paneState(): ChartPaneState {
    return this.$store.state[this.paneId]
  }

  get streamEnabled() {
    return this.paneState.streamEnabled
  }

  get streamDuration() {
    return this.paneState.streamDuration || 4
  }

  setDuration(seconds: number) {
    this.$store.commit(this.paneId + '/SET_STREAM_DURATION', seconds)
  }

  get streamMuted() {
    return this.paneState.streamMuted
  }

  get streamShowTrades() {
    return this.paneState.streamShowTrades
  }

  get streamShowLiquidations() {
    return this.paneState.streamShowLiquidations
  }

  get streamThresholds() {
    return this.paneState.streamThresholds
  }

  get streamLiquidations() {
    return this.paneState.streamLiquidations
  }

  toggle(key: string) {
    this.$store.commit(this.paneId + '/TOGGLE_STREAM_PREFERENCE', key)
  }
}
</script>
