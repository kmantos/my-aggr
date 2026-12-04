<template>
  <div class="settings-charts">
    <div class="settings-section">
      <div class="settings-section__title">Display</div>
      <div class="form-group mb8">
        <label class="checkbox-control">
          <input
            type="checkbox"
            class="form-control"
            :checked="showCandleInfo"
            @change="$store.commit('settings/TOGGLE_CANDLE_INFO')"
          />
          <div></div>
          <span
            class="-inline"
            title="Open, high, low, close, change, buy / sell volume, liquidations and trades of the hovered (or live) candle"
            v-tippy
            >Show candle info</span
          >
        </label>
      </div>
      <div class="form-group mb8">
        <label class="checkbox-control">
          <input
            type="checkbox"
            class="form-control"
            :checked="showMarketStats"
            @change="$store.commit('settings/TOGGLE_MARKET_STATS')"
          />
          <div></div>
          <span
            class="-inline"
            title="Daily change (since 00:00 UTC, like TradingView), funding rate, open interest and Coinbase premium in the chart header"
            v-tippy
            >Show market stats</span
          >
        </label>
      </div>
      <div class="form-group mb8">
        <label class="checkbox-control flex-left">
          <input
            type="checkbox"
            class="form-control"
            :checked="!!timezoneOffset"
            @change="
              $store.commit(
                'settings/SET_TIMEZONE_OFFSET',
                !timezoneOffset
                  ? new Date().getTimezoneOffset() * 60000 * -1
                  : 0
              )
            "
          />
          <div></div>
          <span>Use local time</span>
        </label>
      </div>
      <div class="form-group mb8">
        <label class="checkbox-control">
          <input
            type="checkbox"
            class="form-control"
            :checked="showCountdown"
            @change="$store.commit('settings/TOGGLE_COUNTDOWN')"
          />
          <div></div>
          <span
            class="-inline"
            title="Time left before the candle closes (or progress for tick, volume and bps bars), under the price label"
            v-tippy
            >Show candle countdown</span
          >
        </label>
      </div>
      <div class="form-group mb8">
        <label class="checkbox-control">
          <input
            type="checkbox"
            class="form-control"
            :checked="showHighLow"
            @change="$store.commit('settings/TOGGLE_HIGH_LOW')"
          />
          <div></div>
          <span
            class="-inline"
            title="Dashed lines at the highest and lowest price of the candles on screen, with both prices on the price scale"
            v-tippy
            >Show high &amp; low lines</span
          >
        </label>
      </div>
      <div class="form-group mb8">
        <label class="checkbox-control">
          <input
            type="checkbox"
            class="form-control"
            :checked="showPriceWatermark"
            @change="$store.commit('settings/TOGGLE_PRICE_WATERMARK')"
          />
          <div></div>
          <span class="-inline">Show price in the background</span>
        </label>
      </div>
      <div v-if="showPriceWatermark" class="form-group mb8">
        <label class="checkbox-control">
          <input
            type="checkbox"
            class="form-control"
            :checked="smartPriceWatermark"
            @change="$store.commit('settings/TOGGLE_SMART_PRICE_WATERMARK')"
          />
          <div></div>
          <span class="-inline">
            Smart position
            <i
              class="icon-info ml4"
              title="When the candles touch the background price, it moves to a clear spot (top, middle or bottom, left or right) and stays there until the candles reach it again"
              v-tippy
            ></i>
          </span>
        </label>
      </div>
      <div class="form-group mb8">
        <label class="checkbox-control">
          <input
            type="checkbox"
            class="form-control"
            :checked="flipCharts"
            @change="$store.commit('settings/TOGGLE_CHART_FLIP')"
          />
          <div></div>
          <span class="-inline" title="Turn the price scale upside down" v-tippy
            >Flip</span
          >
        </label>
      </div>
    </div>
    <div class="settings-section">
      <div class="settings-section__title">Refresh</div>
      <div class="form-group mb16">
        <label>
          Refresh charts every
          <code v-text="refreshRateHms" class="text-color-base"></code>
        </label>
        <slider
          :min="0"
          :max="10000"
          :step="100"
          :show-completion="true"
          class="mt8"
          :value="refreshRate"
          @input="$store.commit('settings/SET_CHART_REFRESH_RATE', $event)"
          @reset="$store.commit('settings/SET_CHART_REFRESH_RATE', 1000)"
        ></slider>
      </div>
      <p v-if="refreshRate < 500" class="form-feedback">
        <i class="icon-warning"></i> Low refresh rate can be <u>very</u> CPU
        intensive
      </p>
      <!-- trades: fills grouped into one trade (RAW, none, 1 to 1000 ms) -->
      <div class="form-group mt16">
        <label>
          Trades aggregation
          <code class="text-color-base" v-text="aggregationLengthLabel"></code>
          {{ ' ' }}
          <i
            class="icon-info ml8"
            v-tippy="{ followCursor: true, distance: 32 }"
            :title="aggregationHelp"
          ></i>
        </label>
        <slider
          :min="0"
          :max="aggregationSteps.length - 1"
          :step="1"
          :show-completion="true"
          class="mt8"
          :value="aggregationIndex"
          @input="setAggregation"
          @reset="setAggregation(aggregationSteps.indexOf(1))"
        ></slider>
      </div>
      <p v-if="aggregationLength < 0" class="form-feedback">
        <i class="icon-warning"></i> Processing raw data eats up CPU power
      </p>
    </div>
  </div>
</template>

<script lang="ts">
import { Component, Vue } from 'vue-property-decorator'
import Slider from '@/components/framework/picker/Slider.vue'
import { getHms } from '@/utils/helpers'

/**
 * chart options shared by every chart (main settings > Charts)
 */
@Component({
  name: 'ChartsSettings',
  components: {
    Slider
  }
})
export default class ChartsSettings extends Vue {
  get aggregationLength() {
    return this.$store.state.settings.aggregationLength
  }

  // slider positions: RAW, none, 1ms, 10ms, 100ms, 1000ms
  aggregationSteps = [-1, 0, 1, 10, 100, 1000]

  get aggregationIndex() {
    return Math.max(0, this.aggregationSteps.indexOf(this.aggregationLength))
  }

  get aggregationLengthLabel() {
    if (this.aggregationLength < 0) {
      return 'RAW'
    }

    return this.aggregationLength ? this.aggregationLength + 'ms' : 'none'
  }

  get aggregationHelp() {
    if (this.aggregationLength < 0) {
      return 'Every fill as sent by the exchanges (Binance tick data)'
    }

    if (!this.aggregationLength) {
      return 'Trades as sent by the exchanges (Binance already groups fills of one order)'
    }

    return `Fills of the same market and side within ${this.aggregationLength}ms are merged into one trade`
  }

  setAggregation(index: number) {
    const value = this.aggregationSteps[Math.round(index)]

    if (typeof value === 'number' && value !== this.aggregationLength) {
      this.$store.commit('settings/SET_AGGREGATION_LENGTH', value)
    }
  }

  get refreshRate() {
    return this.$store.state.settings.chartRefreshRate
  }

  get refreshRateHms() {
    return getHms(this.refreshRate)
  }

  get showCountdown() {
    return this.$store.state.settings.showCountdown
  }

  get showHighLow() {
    return this.$store.state.settings.showHighLow
  }

  get showPriceWatermark() {
    return this.$store.state.settings.showPriceWatermark
  }

  get smartPriceWatermark() {
    return this.$store.state.settings.smartPriceWatermark !== false
  }

  get timezoneOffset() {
    return this.$store.state.settings.timezoneOffset
  }

  get showCandleInfo() {
    return this.$store.state.settings.showCandleInfo
  }

  get showMarketStats() {
    return this.$store.state.settings.showMarketStats
  }

  get flipCharts() {
    return this.$store.state.settings.flipCharts
  }
}
</script>
