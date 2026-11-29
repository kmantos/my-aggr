<template>
  <div>
    <ToggableSection
      v-if="!tab || tab === 'thresholds'"
      :auto-open="!!tab"
      class="thresholds"
      title="Thresholds"
      id="trades-thresholds"
      :badge="thresholds.length"
      :disabled="!showTrades"
      inset
    >
      <template #title>
        <label class="checkbox-control -small mr0" @click.stop>
          <input
            type="checkbox"
            class="form-control"
            :checked="showTrades"
            @change="$store.commit(paneId + '/TOGGLE_PREFERENCE', 'showTrades')"
          />
          <div></div>
        </label>
        <div class="toggable-section__title ml16">Trades</div>
        <span class="badge -outline ml8 mrauto">{{ thresholds.length }}</span>
        <label
          class="checkbox-control -extra-small mr0"
          title="Only these 2 colors (no shade per threshold)"
          v-tippy
          @click.stop
        >
          <input
            type="checkbox"
            class="form-control"
            :checked="singleColorTrades"
            @change="
              $store.commit(paneId + '/TOGGLE_PREFERENCE', 'singleColorTrades')
            "
          />
          <div></div>
        </label>
        <ThresholdColor :pane-id="paneId" type="thresholds" side="buy" />
        <ThresholdColor :pane-id="paneId" type="thresholds" side="sell" />
      </template>
      <div class="form-group">
        <thresholds
          :paneId="paneId"
          :thresholds="thresholds"
          label="Trades"
          type="thresholds"
          :colors-disabled="singleColorTrades"
        />
      </div>
    </ToggableSection>
    <ToggableSection
      v-if="!tab || tab === 'thresholds'"
      :auto-open="!!tab"
      class="thresholds"
      id="trades-liquidations"
      :badge="liquidations.length"
      :disabled="!showLiquidations"
      inset
    >
      <template #title>
        <label class="checkbox-control -small mr0" @click.stop>
          <input
            type="checkbox"
            class="form-control"
            :checked="showLiquidations"
            @change="
              $store.commit(paneId + '/TOGGLE_PREFERENCE', 'showLiquidations')
            "
            @click.stop
          />
          <div></div>
        </label>
        <div class="toggable-section__title ml16">Liquidations</div>
        <span class="badge -outline ml8 mrauto">{{ liquidations.length }}</span>
        <label
          class="checkbox-control -extra-small mr0"
          title="Only these 2 colors (no shade per threshold)"
          v-tippy
          @click.stop
        >
          <input
            type="checkbox"
            class="form-control"
            :checked="singleColorLiquidations"
            @change="
              $store.commit(
                paneId + '/TOGGLE_PREFERENCE',
                'singleColorLiquidations'
              )
            "
          />
          <div></div>
        </label>
        <ThresholdColor :pane-id="paneId" type="liquidations" side="buy" />
        <ThresholdColor :pane-id="paneId" type="liquidations" side="sell" />
      </template>
      <div class="form-group">
        <thresholds
          :paneId="paneId"
          :thresholds="liquidations"
          label="Liquidations"
          type="liquidations"
          :colors-disabled="singleColorLiquidations"
        />
      </div>
    </ToggableSection>

    <ToggableSection
      v-if="!tab || tab === 'audio'"
      :auto-open="!!tab"
      title="Audio"
      id="trades-audio"
      inset
    >
      <div class="column mb16">
        <div class="form-group text-nowrap">
          <label class="checkbox-control">
            <input
              type="checkbox"
              class="form-control"
              :disabled="!useAudio"
              :checked="muted"
              @change="$store.commit(paneId + '/TOGGLE_MUTED')"
            />
            <div></div>
            <span>Mute pane</span>
          </label>
        </div>
      </div>
      <div class="form-group" v-if="useAudio && !muted">
        <label>
          Minimum for a trade to trigger a sound
          <i
            class="icon-info mr8"
            v-tippy
            title="Enter the absolute amount<br>or % of significant amount"
          ></i>
        </label>
        <editable
          class="form-control"
          :value="audioThreshold"
          placeholder="10%"
          @input="$store.commit(paneId + '/SET_AUDIO_THRESHOLD', $event)"
        />
      </div>

      <button
        v-if="!useAudio"
        type="button"
        class="btn -text -small -cases"
        @click="$store.commit('settings/TOGGLE_AUDIO', true)"
        title="Click to enable audio"
        v-tippy
      >
        <i class="icon-info mr8 -lower"></i>Audio is currently disabled
      </button>
    </ToggableSection>

    <template v-if="!tab || tab === 'general'">
      <div class="form-group d-flex mb8">
        <label class="-center -inline mb0 mr8">Lines count</label>
        <input
          id="trades-limit"
          style="width: 5rem"
          v-model="rowsInput"
          type="number"
          min="1"
          max="1000"
          step="1"
          class="form-control"
          @change="setMaxRows"
          @keydown.enter="setMaxRows"
        />
      </div>
    </template>

    <template v-if="!tab || tab === 'general'">
      <div class="form-group mb8">
        <label class="checkbox-control -small">
          <input
            type="checkbox"
            class="form-control"
            :checked="showPairs"
            @change="$store.commit(paneId + '/TOGGLE_PREFERENCE', 'showPairs')"
          />
          <div></div>
          <span>
            Show pairs
            <i
              class="icon-info info-tap"
              v-tippy="infoTippy"
              @click.stop.prevent="showInfo"
              title="Show the market's symbol on each trade<br>(ex: BTC-USD)"
            ></i>
          </span>
        </label>
      </div>

      <div class="form-group mb8 mt16">
        <label class="checkbox-control -small">
          <input
            type="checkbox"
            class="form-control"
            :checked="showPrices"
            @change="$store.commit(paneId + '/TOGGLE_PREFERENCE', 'showPrices')"
          />
          <div></div>
          <span>
            Show prices
            <i
              class="icon-info info-tap"
              v-tippy="infoTippy"
              @click.stop.prevent="showInfo"
              title="Show the price of each trade (the volume weighted average price when several fills are grouped together)"
            ></i>
          </span>
        </label>
      </div>
    </template>
  </div>
</template>

<script lang="ts">
import { TradesPaneState } from '@/store/panesSettings/trades'
import { isTouchSupported } from '@/utils/touchevent'
import { Component, Vue, Watch } from 'vue-property-decorator'
import Thresholds from '@/components/settings/Thresholds.vue'
import { formatAmount } from '@/services/productsService'
import ToggableSection from '@/components/framework/ToggableSection.vue'
import ThresholdColor from '@/components/trades/ThresholdColor.vue'

@Component({
  components: {
    Thresholds,
    ThresholdColor,
    ToggableSection
  },
  name: 'TradesSettings',
  props: {
    paneId: {
      type: String,
      required: true
    },
    // only show one tab of the pane dialog (general / thresholds / audio)
    tab: {
      type: String,
      default: null
    }
  }
})
export default class TradesSettings extends Vue {
  paneId: string
  tab: string
  // local copy so typing isn't reset by re-renders, saved on change / enter
  rowsInput: number | string = null

  get useAudio() {
    return this.$store.state.settings.useAudio
  }

  get markets() {
    return this.$store.state.panes.panes[this.paneId].markets
  }

  get maxRows() {
    return (this.$store.state[this.paneId] as TradesPaneState).maxRows
  }

  get thresholds() {
    return (this.$store.state[this.paneId] as TradesPaneState).thresholds
  }

  get liquidations() {
    return (this.$store.state[this.paneId] as TradesPaneState).liquidations
  }

  get showPrices() {
    return (this.$store.state[this.paneId] as TradesPaneState).showPrices
  }

  get showTrades() {
    return (this.$store.state[this.paneId] as TradesPaneState).showTrades
  }

  get showLiquidations() {
    return (this.$store.state[this.paneId] as TradesPaneState).showLiquidations
  }

  get showPairs() {
    return (this.$store.state[this.paneId] as TradesPaneState).showPairs
  }

  get audioThreshold() {
    return (this.$store.state[this.paneId] as TradesPaneState).audioThreshold
  }

  get singleColorTrades() {
    return (this.$store.state[this.paneId] as TradesPaneState).singleColorTrades
  }

  get singleColorLiquidations() {
    return (this.$store.state[this.paneId] as TradesPaneState)
      .singleColorLiquidations
  }

  get muted() {
    return (this.$store.state[this.paneId] as TradesPaneState).muted
  }

  created() {
    this.rowsInput = this.maxRows
  }

  @Watch('maxRows')
  onMaxRowsChange(value: number) {
    this.rowsInput = value
  }

  setMaxRows() {
    this.$store.commit(this.paneId + '/SET_MAX_ROWS', this.rowsInput)

    // invalid values are ignored by the store: show the current value again
    this.rowsInput = this.maxRows
  }

  // info icons: hover on desktop; on touch screens tippy is manual (its touch
  // handling hides it right away) and a tap shows it without toggling the checkbox
  infoTippy = isTouchSupported() ? { trigger: 'manual' } : {}

  showInfo(event: Event) {
    const tip = (event.currentTarget as any)._tippy

    if (tip) {
      tip.show()
    }
  }

  formatAmount(amount) {
    return formatAmount(amount)
  }
}
</script>
<style scoped lang="scss">
.thresholds {
  pointer-events: all;
}
</style>
