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
            title="For car and touch screens: chart headers 50% bigger, easier to tap and at the bottom of the charts (right above the time axis), a bigger settings cog in each header, the header stats (1D, RSI, funding…) on their own row above the header, and bigger fullscreen and settings buttons at the top right"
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
