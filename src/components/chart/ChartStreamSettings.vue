<template>
  <div>
    <div class="stream-settings__subtabs">
      <tabs :value="subTab" @input="subTab = $event">
        <tab name="trades">Trades</tab>
        <tab name="audio">Audio</tab>
      </tabs>
    </div>

    <template v-if="subTab === 'trades'">
    <div class="settings-section">
      <div class="settings-section__title mb8">General</div>
      <label class="checkbox-control">
        <input
          type="checkbox"
          class="form-control"
          :checked="streamEnabled"
          @change="toggle('streamEnabled')"
        />
        <div></div>
        <span>Live stream trades</span>
        <i
          class="icon-info ml8"
          title="Trades show up at the bottom left of the chart and fade out after the duration below (20 at most). Only listens to trades while checked."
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
          @reset="setDuration(10)"
        ></slider>
      </div>
      <div class="stream-settings__colors mt16">
        <label class="mb0 mr8">Colors</label>
        <color-picker-control
          :value="buyColor"
          label="Buy color"
          title="Buys (trades and liquidations)"
          v-tippy
          @input="setColor('buy', $event)"
        />
        <color-picker-control
          class="ml8"
          :value="sellColor"
          label="Sell color"
          title="Sells (trades and liquidations)"
          v-tippy
          @input="setColor('sell', $event)"
        />
      </div>
    </div>
    <div class="settings-section__title mt16 mb8">Thresholds</div>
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
    </template>

    <template v-else>
    <div class="settings-section">
      <label class="checkbox-control">
        <input
          type="checkbox"
          class="form-control"
          :disabled="!useAudio"
          :checked="audioMuted"
          @change="toggle('audioMuted')"
        />
        <div></div>
        <span>Mute chart</span>
        <i
          class="icon-info ml8"
          title="The chart plays a sound for the streamed trades that reach the minimums below (bigger threshold, stronger sound). Trades panes don't play sounds."
          v-tippy
        ></i>
      </label>
      <template v-if="useAudio && !audioMuted">
        <div class="form-group mt16">
          <label>Minimum for a trade to trigger a sound</label>
          <editable
            class="form-control"
            :value="formatAmount(audioMinTrade)"
            placeholder="1M"
            @input="setAudioMin('trade', $event)"
          />
        </div>
        <div class="form-group mt16">
          <label>Minimum for a liquidation to trigger a sound</label>
          <editable
            class="form-control"
            :value="formatAmount(audioMinLiquidation)"
            placeholder="0"
            @input="setAudioMin('liquidation', $event)"
          />
        </div>
      </template>
      <button
        v-if="!useAudio"
        type="button"
        class="btn -text -small -cases mt8"
        @click="$store.commit('settings/TOGGLE_AUDIO', true)"
        title="Click to enable audio"
        v-tippy
      >
        <i class="icon-info mr8 -lower"></i>Audio is currently disabled
      </button>
    </div>
    </template>
  </div>
</template>

<script lang="ts">
import { Component, Prop, Vue } from 'vue-property-decorator'
import Thresholds from '@/components/settings/Thresholds.vue'
import ToggableSection from '@/components/framework/ToggableSection.vue'
import Slider from '@/components/framework/picker/Slider.vue'
import Tabs from '@/components/framework/Tabs.vue'
import Tab from '@/components/framework/Tab.vue'
import ColorPickerControl from '@/components/framework/picker/ColorPickerControl.vue'
import { formatAmount } from '@/services/productsService'
import { ChartPaneState } from '@/store/panesSettings/chart'

/**
 * chart settings > Stream: the live trades shown over the chart (Trades sub tab)
 * and the sounds they play (Audio sub tab)
 */
@Component({
  name: 'ChartStreamSettings',
  components: {
    Thresholds,
    ToggableSection,
    Slider,
    ColorPickerControl,
    Tabs,
    Tab
  }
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
    return this.paneState.streamDuration || 10
  }

  setDuration(seconds: number) {
    this.$store.commit(this.paneId + '/SET_STREAM_DURATION', seconds)
  }

  subTab = 'trades'

  get useAudio() {
    return this.$store.state.settings.useAudio
  }

  get audioMuted() {
    return this.paneState.audioMuted
  }

  get audioMinTrade() {
    return this.paneState.audioMinTrade
  }

  get audioMinLiquidation() {
    return this.paneState.audioMinLiquidation
  }

  // default: the app's buy / sell colors (the stream's current colors)
  get buyColor() {
    return this.paneState.streamBuyColor || this.$store.state.settings.buyColor
  }

  get sellColor() {
    return (
      this.paneState.streamSellColor || this.$store.state.settings.sellColor
    )
  }

  setColor(side: 'buy' | 'sell', value: string) {
    this.$store.commit(this.paneId + '/SET_STREAM_COLOR', { side, value })
  }

  setAudioMin(type: 'trade' | 'liquidation', value: string) {
    this.$store.commit(this.paneId + '/SET_AUDIO_MIN', { type, value })
  }

  formatAmount(amount: number) {
    return amount ? formatAmount(amount) : '0'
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

<style scoped lang="scss">
.stream-settings__subtabs {
  margin-bottom: 1rem;
}

.stream-settings__colors {
  display: flex;
  align-items: center;
}
</style>
