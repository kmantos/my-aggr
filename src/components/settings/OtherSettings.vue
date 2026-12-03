<template>
  <div>
    <div class="form-group mb8">
      <label class="checkbox-control">
        <input
          type="checkbox"
          class="form-control"
          :checked="autoHideHeaders"
          @change="$store.commit('settings/TOGGLE_AUTO_HIDE_HEADERS')"
        />
        <div></div>
        <span>Floating headers</span>
      </label>
    </div>
    <transition-height :duration="5000">
      <!-- padding, not margin: the settings cards drop the margin of the
      last item, and this one is alone in its transition wrapper -->
      <div
        v-if="autoHideHeaders"
        key="a"
        class="form-group"
        style="padding-bottom: 0.5rem"
      >
        <label class="checkbox-control">
          <input
            type="checkbox"
            class="form-control"
            :checked="autoHideNames"
            @change="$store.commit('settings/TOGGLE_AUTO_HIDE_NAMES')"
          />
          <div></div>
          <span>Auto hide names</span>
        </label>
      </div>
    </transition-height>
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
          Bigger pane headers
          <i
            class="icon-info ml8"
            title="Pane headers 50% bigger, easier to tap (car screen, touch screens)"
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
          :checked="chartHeaderAtBottom"
          @change="$store.commit('settings/TOGGLE_CHART_HEADER_AT_BOTTOM')"
        />
        <div></div>
        <span>
          Chart header at the bottom
          <i
            class="icon-info ml8"
            title="Chart pane headers become a footer, right above the time axis (car screens)"
            v-tippy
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
          :checked="pauseTradesOnHover"
          @change="$store.commit('settings/TOGGLE_PAUSE_TRADES_ON_HOVER')"
        />
        <div></div>
        <span>Pause trades when hovering</span>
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
import TransitionHeight from '@/components/framework/TransitionHeight.vue'

@Component({
  name: 'OtherSettings',
  components: {
    TransitionHeight
  }
})
export default class OtherSettings extends Vue {
  get autoHideHeaders() {
    return this.$store.state.settings.autoHideHeaders
  }

  get autoHideNames() {
    return this.$store.state.settings.autoHideNames
  }

  get largeHeaders() {
    return this.$store.state.settings.largeHeaders
  }

  get chartHeaderAtBottom() {
    return this.$store.state.settings.chartHeaderAtBottom
  }

  get locked() {
    return this.$store.state.panes.locked
  }

  get pauseTradesOnHover() {
    return this.$store.state.settings.pauseTradesOnHover
  }

  get showAlertsLabel() {
    return this.$store.state.settings.showAlertsLabel
  }
}
</script>
