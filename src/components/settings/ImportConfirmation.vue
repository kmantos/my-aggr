<template>
  <Dialog @clickOutside="close(false)" size="wide">
    <template v-slot:header>
      <div class="dialog__title">Import a workspace</div>
    </template>
    <div class="form-group mb16 import-confirmation__name">
      <label>Name</label>
      <input type="text" class="form-control w-100" v-model="workspace.name" />
    </div>
    <p class="import-confirmation__meta">
      Created {{ createdAt }} ago · updated {{ updatedAt }} ago · v{{
        workspace.version || 0
      }}
    </p>
    <summary-list :sections="sections" />
    <p class="import-confirmation__note">
      <i class="icon-info"></i> Added next to your workspaces and opened;
      nothing else changes.
    </p>
    <template v-slot:footer>
      <button type="button" class="btn -text mr8" @click="close(false)">
        Cancel
      </button>
      <button type="button" class="btn -accent" @click="close(workspace)">
        <i class="icon-upload mr8"></i> Import
      </button>
    </template>
  </Dialog>
</template>

<script lang="ts">
import Dialog from '@/components/framework/Dialog.vue'
import DialogMixin from '@/mixins/dialogMixin'
import { Workspace } from '@/types/types'
import { ago } from '@/utils/helpers'
import { summarizeWorkspace } from '@/utils/backupSummary'
import SummaryList from './SummaryList.vue'

export default {
  props: {
    workspace: {
      required: true,
      type: Object as () => Workspace
    }
  },
  mixins: [DialogMixin],
  computed: {
    createdAt() {
      return ago(this.workspace.createdAt)
    },
    updatedAt() {
      return ago(this.workspace.updatedAt)
    },
    // charts (with their markets), indicators, settings
    sections() {
      return summarizeWorkspace(this.workspace)
    }
  },
  components: {
    Dialog,
    SummaryList
  }
}
</script>

<style lang="scss" scoped>
.import-confirmation__name {
  max-width: 24rem;
}

.import-confirmation__meta {
  margin: -0.5rem 0 1rem;
  font-size: 0.8125rem;
  color: var(--theme-color-50);
}

.import-confirmation__note {
  margin: 0.75rem 0 0;
  font-size: 0.8125rem;
  color: var(--theme-color-50);

  i {
    margin-right: 0.25rem;
  }
}
</style>
