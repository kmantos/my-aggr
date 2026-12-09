<template>
  <div>
    <div class="form-group mb8">
      <label class="checkbox-control">
        <input
          type="checkbox"
          class="form-control"
          :checked="largeHeaders"
          @change="$store.commit('settings/TOGGLE_LARGE_HEADERS')"
        />
        <div></div>
        <span>
          Car mode
          <i
            class="icon-info ml8 info-tap"
            title="For car and touch screens: chart headers 50% bigger and easier to tap, a bigger settings cog in each header, bigger fullscreen and settings buttons, and the header stats (1D, RSI, funding…) on their own row under the header"
            v-tippy
            @click.stop.prevent
          ></i>
        </span>
      </label>
    </div>
    <div class="form-group mb8">
      <label class="checkbox-control">
        <input
          type="checkbox"
          class="form-control"
          :checked="chartHeaderAtBottom"
          @change="$store.commit('settings/TOGGLE_CHART_HEADER_AT_BOTTOM')"
        />
        <div></div>
        <span>
          Move header to bottom
          <i
            class="icon-info ml8 info-tap"
            title="The chart headers move right above the time axis, the fullscreen and settings bar moves to the top right (car screens)"
            v-tippy
            @click.stop.prevent
          ></i>
        </span>
      </label>
    </div>
    <div class="form-group mb8">
      <label class="checkbox-control -animations">
        <input
          type="checkbox"
          class="form-control"
          :checked="locked"
          @change="$store.commit('panes/TOGGLE_LAYOUT')"
        />
        <div></div>
        <span>
          {{ locked ? 'Layout is locked 🔒' : 'Layout is unlocked' }}
        </span>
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
              !timezoneOffset ? new Date().getTimezoneOffset() * 60000 * -1 : 0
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
</template>

<script lang="ts">
import { Component, Vue } from 'vue-property-decorator'

@Component({
  name: 'OtherSettings'
})
export default class OtherSettings extends Vue {
  get largeHeaders() {
    return this.$store.state.settings.largeHeaders
  }

  get chartHeaderAtBottom() {
    return this.$store.state.settings.chartHeaderAtBottom
  }

  get locked() {
    return this.$store.state.panes.locked
  }

  get timezoneOffset() {
    return this.$store.state.settings.timezoneOffset
  }

  get flipCharts() {
    return this.$store.state.settings.flipCharts
  }
}
</script>
