<template>
  <div class="threshold-dropdown">
    <h3>@ {{ formatAmount(threshold.amount) }}</h3>
    <button type="button" class="btn -red mt8" @click="removeThreshold">
      <i class="icon-trash mr8"></i> Remove
    </button>
  </div>
</template>

<script lang="ts">
import { Component, Vue } from 'vue-property-decorator'
import dialogService from '../../services/dialogService'
import { formatAmount } from '../../services/productsService'
import { Threshold } from '../../store/panesSettings/trades'

@Component({
  name: 'ThresholdDropdown',
  components: {},
  props: {
    paneId: {
      type: String,
      required: true
    },
    threshold: {
      required: true
    },
    canDelete: {
      default: false
    }
  }
})
export default class ThresholdDropdown extends Vue {
  private paneId: string
  private threshold: Threshold
  private canDelete: boolean

  formatAmount(value) {
    return formatAmount(value)
  }

  removeThreshold() {
    if (!this.canDelete) {
      dialogService.confirm({
        message: `You can't delete the threshold because there is only 2 and the minimum is 2`,
        cancel: null
      })

      return
    }

    this.$store.commit(this.paneId + '/DELETE_THRESHOLD', this.threshold.id)
    this.$emit('input', null)
  }
}
</script>
<style lang="scss" scoped>
.threshold-dropdown {
  background-color: var(--theme-background-100);
  border-radius: 4px;
  padding: 1rem;
  max-width: 220px;

  .form-group {
    min-width: 1px;

    .form-control {
      background: none;
      border: 1px solid var(--theme-background-300);
      color: var(--theme-color-base);
    }
  }

  code {
    color: var(--theme-color-base);
    font-weight: 600;
  }

  h3 {
    font-weight: 400;
    margin: 0 0 1rem;
    color: var(--theme-color-base);

    [contenteditable] {
      color: black;
      background-color: white;
      padding: 0.25rem;
      border-radius: 1px;
      font-size: 0.75rem;
      vertical-align: top;
      font-family: inherit;
    }
  }
}
</style>
