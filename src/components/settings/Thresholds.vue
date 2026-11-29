<template>
  <div class="thresholds">
    <table class="table thresholds-table">
      <transition-group name="flip-list" tag="tbody">
        <tr v-for="(threshold, index) in thresholds" :key="threshold.id">
          <td class="table-input table-min">
            <label
              class="checkbox-control -extra-small mb4"
              v-if="index === thresholds.length - 1"
              title="Set as maximum amount"
              v-tippy
            >
              <input
                type="checkbox"
                class="form-control"
                :checked="capToLastThreshold"
                @change="toggleMaximumThreshold(threshold)"
              />
              <div></div>
            </label>
          </td>
          <td class="table-input">
            <div class="thresholds-table__threshold">
              <i class="icon icon-currency"></i>
              <editable
                placeholder="Amount*"
                class="w-100"
                :value="formatAmount(threshold.amount)"
                @input="
                  $store.commit(paneId + '/SET_THRESHOLD_AMOUNT', {
                    id: threshold.id,
                    value: $event
                  })
                "
              />
              <small
                class="text-danger"
                v-if="index === thresholds.length - 1 && threshold.max"
                title="Will only show trades below that amount"
              >
                <strong>MAX</strong>
              </small>
            </div>
          </td>
          <td class="table-action">
            <button
              type="button"
              class="btn -text"
              :disabled="thresholds.length <= 2"
              title="Remove"
              v-tippy
              @click="removeThreshold(threshold.id)"
            >
              <i class="icon-trash"></i>
            </button>
          </td>
        </tr>
      </transition-group>
    </table>

    <div class="d-flex mt8">
      <button
        type="button"
        class="btn -nowrap -text -start mlauto"
        v-tippy
        title="Add a threshold"
        @click="$store.commit(paneId + '/ADD_THRESHOLD', type)"
      >
        <i class="icon-plus"></i>
      </button>
    </div>
  </div>
</template>

<script lang="ts">
import { Component, Vue } from 'vue-property-decorator'
import { formatAmount } from '@/services/productsService'
import { Threshold } from '@/store/panesSettings/trades'

@Component({
  name: 'Thresholds',
  props: {
    paneId: {
      type: String,
      required: true
    },
    label: {
      type: String,
      default: null
    },
    thresholds: {
      required: true
    },
    type: {
      type: String,
      default: 'thresholds'
    }
  }
})
export default class Thresholds extends Vue {
  paneId: string
  thresholds: Threshold[]
  type: string

  private _onStoreMutation: () => void

  get capToLastThreshold() {
    return this.thresholds[this.thresholds.length - 1].max
  }

  created() {
    this._onStoreMutation = this.$store.subscribe(mutation => {
      switch (mutation.type) {
        case this.paneId + '/SET_THRESHOLD_AMOUNT':
        case this.paneId + '/DELETE_THRESHOLD':
        case this.paneId + '/ADD_THRESHOLD':
          this.reorderThresholds()
          break
      }
    })
  }

  beforeDestroy() {
    this._onStoreMutation()
  }

  reorderThresholds() {
    this.thresholds.sort((a, b) => a.amount - b.amount)
  }

  // a pane keeps at least 2 thresholds (the button is disabled below that)
  removeThreshold(id: string) {
    if (this.thresholds.length <= 2) {
      return
    }

    this.$store.commit(this.paneId + '/DELETE_THRESHOLD', id)
  }

  formatAmount(amount, precision?) {
    return formatAmount(amount, precision)
  }

  toggleMaximumThreshold(threshold) {
    this.$store.commit(this.paneId + '/TOGGLE_THRESHOLD_MAX', threshold.id)
  }
}
</script>

<style lang="scss">
.thresholds {
  position: relative;
  z-index: 1;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  -moz-user-select: none;
  -ms-user-select: none;
  user-select: none;
}

.thresholds-table {
  &__threshold {
    display: flex;
    align-items: center;
    gap: 0.25rem;

    i {
      color: var(--theme-buy-100);
      top: 0;
    }
  }
}
</style>
