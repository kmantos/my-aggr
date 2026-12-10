<template>
  <Dialog @clickOutside="close(false)" size="small">
    <template v-slot:header>
      <div class="dialog__title">{{ title }}</div>
    </template>
    <p v-if="intro" class="backup-dialog__intro">{{ intro }}</p>
    <summary-list :sections="sections" />
    <p v-if="excluded" class="backup-dialog__excluded">
      <i class="icon-info"></i> {{ excluded }}
    </p>
    <div v-if="warning" class="backup-dialog__warning">
      <i class="icon-warning"></i>
      <span>{{ warning }}</span>
    </div>
    <template v-slot:footer>
      <button type="button" class="btn -text mr8" @click="close(false)">
        Cancel
      </button>
      <button
        type="button"
        class="btn"
        :class="okClass"
        v-autofocus
        @click="close(true)"
      >
        <i v-if="okIcon" class="mr8" :class="okIcon"></i> {{ ok }}
      </button>
    </template>
  </Dialog>
</template>

<script lang="ts">
import Dialog from '@/components/framework/Dialog.vue'
import DialogMixin from '@/mixins/dialogMixin'
import SummaryList from './SummaryList.vue'

// what an export will save / an imported file holds, before going on
export default {
  components: { Dialog, SummaryList },
  mixins: [DialogMixin],
  props: {
    title: { type: String, required: true },
    intro: { type: String, default: null },
    sections: { type: Array, required: true },
    // left out of the file
    excluded: { type: String, default: null },
    // what the import replaces
    warning: { type: String, default: null },
    ok: { type: String, default: 'Continue' },
    okIcon: { type: String, default: null },
    okClass: { type: String, default: '-accent' }
  }
}
</script>

<style lang="scss" scoped>
.backup-dialog__intro {
  margin: 0 0 1rem;
  color: var(--theme-color-100);
}

.backup-dialog__excluded {
  margin: 0.75rem 0 0;
  font-size: 0.8125rem;
  color: var(--theme-color-50);

  i {
    margin-right: 0.25rem;
  }
}

.backup-dialog__warning {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  margin-top: 1rem;
  padding: 0.75rem;
  border-radius: var(--radius-lg, 0.75rem);
  background-color: rgba(235, 30, 47, 0.12);
  color: var(--theme-sell-base, #ef4f5f);
  font-size: 0.875rem;
  line-height: 1.4;
}
</style>
