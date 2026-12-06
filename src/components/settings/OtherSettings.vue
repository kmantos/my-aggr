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
          Bigger chart headers
          <i
            class="icon-info ml8 info-tap"
            title="Chart headers 50% bigger, easier to tap (car screen, touch screens)"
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
          :checked="showAlertsLabel"
          @change="$store.commit('settings/TOGGLE_ALERTS_LABEL')"
        />
        <div></div>
        <span>Show alert labels</span>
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

  get showAlertsLabel() {
    return this.$store.state.settings.showAlertsLabel
  }
}
</script>
