<template>
  <div>
    <div class="stream-settings__subtabs">
      <tabs :value="subTab" @input="subTab = $event">
        <tab name="general">General</tab>
        <tab name="trades">Trades</tab>
        <tab name="bubbles">Big trades</tab>
        <tab name="audio">Audio</tab>
      </tabs>
    </div>

    <div v-if="subTab === 'general'" class="settings-section">
      <div class="form-group">
        <label>
          Duration
          <code class="text-color-base">{{ streamDuration }}s</code>{{ ' '
          }}<i
            class="icon-info ml8"
            title="How long a trade stays on the chart before fading out (20 trades at most at once)"
            v-tippy
          ></i>
        </label>
        <slider
          class="mt8"
          :min="1"
          :max="10"
          :step="1"
          :show-completion="true"
          :value="streamDuration"
          @input="setDuration"
          @reset="setDuration(10)"
        ></slider>
      </div>
      <div class="form-group stream-settings__row mt16">
        <label class="mb0 mr8" :for="paneId + '-stream-total'">
          Total trades{{ ' '
          }}<i
            class="icon-info ml8"
            title="Trades kept in the history (1 to 1000): hover the trades on the chart, or tap them on touch screens, then scroll up for the older ones"
            v-tippy
          ></i>
        </label>
        <input
          :id="paneId + '-stream-total'"
          class="form-control stream-settings__number"
          type="number"
          min="1"
          max="1000"
          step="1"
          :value="streamMaxTrades"
          @change="setMaxTrades"
          @keydown.enter="setMaxTrades"
        />
      </div>
      <label class="checkbox-control mt16">
        <input
          type="checkbox"
          class="form-control"
          :checked="streamShowPairs"
          @change="toggle('streamShowPairs')"
        />
        <div></div>
        <span>Show pairs</span>
        <i
          class="icon-info ml8 info-tap"
          title="Show the market's symbol on each trade (ex: BTCUSDT)"
          v-tippy
          @click.stop.prevent
        ></i>
      </label>
      <!-- the amount is always shown -->
      <label
        v-for="part of streamParts"
        :key="part.key"
        class="checkbox-control mt16"
      >
        <input
          type="checkbox"
          class="form-control"
          :checked="paneState[part.key] !== false"
          @change="toggle(part.key)"
        />
        <div></div>
        <span>{{ part.label }}</span>
        <i
          class="icon-info ml8 info-tap"
          :title="part.info"
          v-tippy
          @click.stop.prevent
        ></i>
      </label>
      <div class="stream-settings__row mt16">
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

    <template v-else-if="subTab === 'trades' || subTab === 'bubbles'">
      <div v-if="subTab === 'bubbles'" class="form-group mb8">
        <label class="checkbox-control">
          <input
            type="checkbox"
            class="form-control"
            :checked="paneState.bubbles"
            @change="toggle('bubbles')"
          />
          <div></div>
          <span>Show big trades pills on this chart</span>
          <i
            class="icon-info ml8 info-tap"
            title="A single trade reaching its amount below starts a pill under the background price (where it would be when turned off): total and trades count. Then it eats every next trade of its side that the stream shows (liquidations: both sides, orange), each one adding to its total and starting its 1 minute clock again: one buy, one sell and one liquidation pill at most. Its colored background drains right to left with the time left, then it goes"
            v-tippy
            @click.stop.prevent
          ></i>
        </label>
      </div>
      <div
        v-if="subTab === 'bubbles'"
        class="form-group mb16 settings-suboption"
        :class="{ '-disabled': !paneState.bubbles }"
      >
        <label class="checkbox-control">
          <input
            type="checkbox"
            class="form-control"
            :disabled="!paneState.bubbles"
            :checked="paneState.bubbleStreamKeep !== false"
            @change="toggle('bubbleStreamKeep')"
          />
          <div></div>
          <span>Keep their trades in the stream for 1 minute</span>
          <i
            class="icon-info ml8 info-tap"
            title="A trade that starts or adds to a pill stays in the stream as long as its pill (1 minute) instead of fading out. Its background shrinks from right to left with the time left, then it turns to dust"
            v-tippy
            @click.stop.prevent
          ></i>
        </label>
      </div>
      <ToggableSection
        v-for="section of subTab === 'bubbles' ? bubbleSections : sections"
        :key="section.type"
        class="thresholds"
        :id="'chart-stream-' + section.id"
        :badge="paneState[section.type].length"
        :disabled="!paneState[section.show]"
        card
      >
        <template #title>
          <label class="checkbox-control -small mr0" @click.stop>
            <input
              type="checkbox"
              class="form-control"
              :checked="paneState[section.show]"
              @change="toggle(section.show)"
            />
            <div></div>
          </label>
          <div class="settings-section__title mb0 ml8">
            {{ section.label }}
          </div>
          <i
            class="icon-info ml8"
            :title="section.info"
            v-tippy
            @click.stop
          ></i>
          <span class="badge -outline ml8 mrauto">
            {{ paneState[section.type].length }}
          </span>
        </template>
        <div class="form-group">
          <thresholds
            :paneId="paneId"
            :thresholds="paneState[section.type]"
            :label="section.label"
            :type="section.type"
          />
        </div>
      </ToggableSection>
    </template>

    <div v-else class="settings-section">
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
          class="icon-info ml8 info-tap"
          title="The chart plays a sound for the trades of its stream that reach the minimums below (bigger threshold, stronger sound)"
          v-tippy
          @click.stop.prevent
        ></i>
      </label>
      <template v-if="useAudio && !audioMuted">
        <div
          v-for="minimum of audioMinimums"
          :key="minimum.type"
          class="form-group mt16"
        >
          <label>{{ minimum.label }}</label>
          <editable
            class="form-control"
            :value="formatAmount(paneState[minimum.key])"
            placeholder="0"
            @input="setAudioMin(minimum.type, $event)"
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
import {
  ChartPaneState,
  DEFAULT_STREAM_MAX_TRADES
} from '@/store/panesSettings/chart'

// Trades sub tab: one card per list
const SECTIONS = [
  {
    id: 'spot',
    label: 'Spot',
    type: 'streamSpot',
    show: 'streamShowSpot',
    info: 'Trades of the spot markets in the chart sources, from the first amount'
  },
  {
    id: 'futures',
    label: 'Futures',
    type: 'streamFutures',
    show: 'streamShowFutures',
    info: 'Trades of the perpetual and futures markets in the chart sources, from the first amount'
  },
  {
    id: 'liquidations',
    label: 'Liquidations',
    type: 'streamLiquidations',
    show: 'streamShowLiquidations',
    info: 'Liquidations of the markets in the chart sources, from the first amount'
  }
]

// General sub tab: the parts of a streamed trade (the amount always shows)
const STREAM_PARTS = [
  {
    key: 'streamShowIcon',
    label: 'Show icon',
    info: "The exchange's logo on each trade"
  },
  {
    key: 'streamShowPrice',
    label: 'Show price',
    info: 'The price of each trade'
  },
  {
    key: 'streamShowPill',
    label: 'Show pill',
    info: 'SPOT, PERPS or LIQ at the end of each trade'
  }
]

// Bubbles sub tab: their own lists (very big trades)
const BUBBLE_SECTIONS = [
  {
    id: 'bubble-spot',
    label: 'Spot',
    type: 'bubbleSpot',
    show: 'bubbleShowSpot',
    info: 'A spot trade from the first amount starts a pill'
  },
  {
    id: 'bubble-futures',
    label: 'Futures',
    type: 'bubbleFutures',
    show: 'bubbleShowFutures',
    info: 'A futures trade from the first amount starts a pill'
  },
  {
    id: 'bubble-liquidations',
    label: 'Liquidations',
    type: 'bubbleLiquidations',
    show: 'bubbleShowLiquidations',
    info: 'A liquidation from the first amount starts an orange pill'
  }
]

// Audio sub tab: one minimum per list
const AUDIO_MINIMUMS = [
  {
    type: 'spot',
    key: 'audioMinSpot',
    label: 'Minimum for a spot trade to trigger a sound'
  },
  {
    type: 'futures',
    key: 'audioMinFutures',
    label: 'Minimum for a futures trade to trigger a sound'
  },
  {
    type: 'liquidation',
    key: 'audioMinLiquidation',
    label: 'Minimum for a liquidation to trigger a sound'
  }
]

/**
 * chart settings > Stream: the live trades shown over the chart and their
 * history (General sub tab), the amounts shown for spot, futures and
 * liquidations (Trades sub tab), the very big ones shown as bubbles on the
 * chart (Bubbles sub tab) and the sounds they play (Audio sub tab)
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

  subTab = 'general'
  sections = SECTIONS
  bubbleSections = BUBBLE_SECTIONS
  streamParts = STREAM_PARTS
  audioMinimums = AUDIO_MINIMUMS

  get paneState(): ChartPaneState {
    return this.$store.state[this.paneId]
  }

  get streamDuration() {
    return this.paneState.streamDuration || 10
  }

  get streamMaxTrades() {
    return this.paneState.streamMaxTrades || DEFAULT_STREAM_MAX_TRADES
  }

  get streamShowPairs() {
    return this.paneState.streamShowPairs
  }

  get useAudio() {
    return this.$store.state.settings.useAudio
  }

  get audioMuted() {
    return this.paneState.audioMuted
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

  setDuration(seconds: number) {
    this.$store.commit(this.paneId + '/SET_STREAM_DURATION', seconds)
  }

  // invalid input: back to the current value
  setMaxTrades(event: Event) {
    const input = event.target as HTMLInputElement

    this.$store.commit(this.paneId + '/SET_STREAM_MAX_TRADES', input.value)

    input.value = String(this.streamMaxTrades)
  }

  setColor(side: 'buy' | 'sell', value: string) {
    this.$store.commit(this.paneId + '/SET_STREAM_COLOR', { side, value })
  }

  setAudioMin(type: 'spot' | 'futures' | 'liquidation', value: string) {
    this.$store.commit(this.paneId + '/SET_AUDIO_MIN', { type, value })
  }

  formatAmount(amount: number) {
    return amount ? formatAmount(amount) : '0'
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

.stream-settings__row {
  display: flex;
  align-items: center;
}

.stream-settings__number {
  width: 5rem;
}
</style>
