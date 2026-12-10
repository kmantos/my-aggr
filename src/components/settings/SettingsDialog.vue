<template>
  <Dialog
    @clickOutside="close"
    class="settings-dialog"
    contentClass="settings"
    size="wide"
    sheet
  >
    <template #header>
      <div class="dialog__title">Settings</div>
    </template>
    <template v-slot:subheader>
      <tabs :value="tab" @input="tab = $event">
        <tab name="general">General</tab>
        <tab name="data">Data</tab>
        <tab name="workspaces">Workspaces</tab>
        <tab name="status">Status</tab>
        <tab name="danger">Danger zone</tab>
      </tabs>
    </template>
    <div v-if="tab === 'workspaces' && currentWorkspace" class="settings-tab">
      <div class="settings-section">
        <div class="settings-section__header">
          <div class="settings-section__title mb0">Workspaces</div>
          <Btn type="button" class="btn -small" @click="createBlankWorkspace">
            <i class="icon-plus mr4"></i> New
          </Btn>
        </div>
        <table class="table workspaces__list">
          <tbody>
            <tr
              v-for="workspace of workspaces"
              :key="workspace.id"
              class="option -action"
              :class="{ '-current': workspace.id === currentWorkspace.id }"
              @click="openWorkspace(workspace.id)"
            >
              <td class="table-ellipsis text-nowrap">
                <span class="workspaces__name">{{ workspace.name }}</span>
                <span
                  v-if="workspace.id === currentWorkspace.id"
                  class="workspaces__current"
                  >Current</span
                >
                <small class="workspaces__updated -below text-color-50">
                  updated {{ ago(workspace.updatedAt) }} ago
                </small>
              </td>
              <td
                class="workspaces__updated -column table-min text-nowrap text-color-50"
              >
                updated {{ ago(workspace.updatedAt) }} ago
              </td>
              <td class="table-action">
                <button
                  type="button"
                  class="btn -text -small"
                  @click.stop="toggleWorkspaceDropdown($event, workspace.id)"
                >
                  <i class="icon-more"></i>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <dropdown v-model="workspaceDropdownTrigger">
        <button
          type="button"
          class="dropdown-item"
          @click="renameWorkspace(workspaceDropdownId)"
        >
          <i class="icon-edit"></i>
          <span>Rename</span>
        </button>
        <div class="dropdown-divider"></div>
        <button
          type="button"
          class="dropdown-item"
          @click="removeWorkspace(workspaceDropdownId)"
        >
          <i class="icon-trash"></i>
          <span>Remove</span>
        </button>
      </dropdown>

      <div class="settings-section">
        <div class="settings-section__title">Backup</div>
        <p class="settings-section__text">
          Save everything (workspaces, indicators, presets, alerts) to a file,
          or import a backup / workspace file.
        </p>
        <div class="d-flex -gap16">
          <button type="button" class="btn" @click="exportDatabase">
            <i class="icon-download mr8"></i> Export
          </button>
          <button type="button" class="btn -text" @click="importFile">
            <i class="icon-upload mr8"></i> Import
          </button>
        </div>
      </div>
    </div>

    <div v-if="tab === 'danger'" class="settings-tab">
      <div class="settings-section -danger">
        <div class="settings-section__title">Reset to default</div>
        <p class="settings-section__text">
          Removes every workspace, indicator, preset, alert and setting, then
          reloads the site as on a first visit. Export a backup first
          (Workspaces tab) if you may want them back.
        </p>
        <button type="button" class="btn -red" @click="reset">
          <i class="icon-warning mr8"></i> Reset everything
        </button>
      </div>
    </div>

    <!-- display, refresh and trades aggregation -->
    <div v-if="tab === 'data'" class="settings-tab">
      <charts-settings />
    </div>

    <div v-if="tab === 'status'" class="settings-tab">
      <status-settings />
    </div>

    <div v-if="tab === 'general'" class="settings-tab">
      <div class="settings-section">
        <div class="settings-section__title">
          Charts
          <span class="settings-charts__count ml8"
            >{{ chartsCount }} of {{ maxCharts }}</span
          >
        </div>
        <div class="form-group d-flex settings-charts">
          <button
            type="button"
            class="btn"
            :class="{ '-full': chartsFull }"
            @click="addChart"
          >
            <i class="icon-plus mr8"></i>
            Add a chart
          </button>
        </div>
      </div>
      <div class="settings-section">
        <div class="settings-section__title">Sound</div>
        <audio-settings />
      </div>
      <div class="settings-section">
        <div class="settings-section__title">Interface</div>
        <other-settings />
      </div>
    </div>

    <template v-slot:footer>
      <a
        class="btn -text mlauto"
        href="https://github.com/kmantos/my-aggr"
        target="_blank"
        v-tippy
        title="Github"
      >
        v{{ version }}&nbsp;<sup class="settings-footer__version">{{
          buildDate
        }}</sup>
      </a>
    </template>
  </Dialog>
</template>

<script>
import { ago, browseFile } from '../../utils/helpers'

import Dialog from '@/components/framework/Dialog.vue'
import dialogService from '../../services/dialogService'
import AudioSettings from './AudioSettings.vue'
import OtherSettings from './OtherSettings.vue'
import ChartsSettings from './ChartsSettings.vue'
import StatusSettings from './StatusSettings.vue'
import Tabs from '@/components/framework/Tabs.vue'
import Tab from '@/components/framework/Tab.vue'
import Btn from '@/components/framework/Btn.vue'
import importService from '@/services/importService'
import workspacesService from '@/services/workspacesService'
import { summarizeTables } from '@/utils/backupSummary'

import DialogMixin from '@/mixins/dialogMixin'
import { PaneType } from '@/store/panes'
import { getMaxCharts } from '@/utils/constants'

export default {
  mixins: [DialogMixin],
  components: {
    Btn,
    // eslint-disable-next-line vue/no-reserved-component-names
    Dialog,
    AudioSettings,
    OtherSettings,
    ChartsSettings,
    StatusSettings,
    Tabs,
    Tab
  },
  data() {
    return {
      tab: 'general',
      currentWorkspace: null,
      workspaces: [],
      workspaceDropdownId: null,
      workspaceDropdownTrigger: null
    }
  },
  computed: {
    version() {
      return this.$store.state.app.version
    },

    buildDate() {
      return this.$store.state.app.buildDate
    },

    chartsCount() {
      return Object.keys(this.$store.state.panes.panes).length
    },

    maxCharts() {
      return getMaxCharts()
    },

    // no room for another chart (a click says why)
    chartsFull() {
      return this.chartsCount >= this.maxCharts
    }
  },

  async created() {
    await this.getWorkspaces()
  },

  methods: {
    addChart() {
      this.$store.dispatch('panes/addPane', { type: PaneType.chart })
    },

    async getWorkspaces() {
      const workspaces = (await workspacesService.getWorkspaces()).sort(
        (a, b) => b.updatedAt - a.updatedAt
      )
      this.workspaces = workspaces
      const workspace = workspacesService.workspace

      this.currentWorkspace = {
        name: workspace.name,
        id: workspace.id,
        updatedAt: ago(workspace.updatedAt),
        createdAt: ago(workspace.createdAt),
        states: null
      }
    },

    openWorkspace(id) {
      window.location.href = window.location.href.replace(
        this.currentWorkspace.id,
        id
      )

      if (workspacesService.urlStrategy === 'hash') {
        window.location.reload()
      }
    },

    async removeWorkspace(id = this.workspaceDropdownId) {
      const workspace = await workspacesService.getWorkspace(id)

      const isCurrent =
        this.currentWorkspace && this.currentWorkspace.id === workspace.id

      if (isCurrent) {
        await this.close()
      }

      if (
        !(await dialogService.confirm(
          `Delete ${isCurrent ? 'current workspace' : 'workspace'} ${
            workspace.name
          } ?`
        ))
      ) {
        return
      }

      await workspacesService.removeWorkspace(workspace.id)

      if (isCurrent) {
        let nextWorkspace = this.workspaces
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .find(w => w.id !== workspace.id)

        if (!nextWorkspace) {
          nextWorkspace = await workspacesService.createWorkspace()
        }

        await workspacesService.setCurrentWorkspace(nextWorkspace)
      }

      if (!isCurrent) {
        return this.getWorkspaces()
      }
    },

    async createBlankWorkspace() {
      const name = await dialogService.prompt({
        label: 'Name',
        action: 'New workspace',
        placeholder: 'Workspace name',
        submitLabel: 'Create',
        required: true
      })

      if (typeof name !== 'string' || !name.trim()) {
        return
      }

      await this.close()
      const workspace = await workspacesService.createWorkspace(name)

      await workspacesService.setCurrentWorkspace(workspace)
    },

    // full backup (database export) or a workspace / preset / indicator file
    async importFile() {
      try {
        const file = await browseFile()

        if (!file) {
          return
        }

        await importService.importAnything(file)
      } catch (error) {
        this.$store.dispatch('app/showNotice', {
          title: error.message,
          type: 'error',
          timeout: 60000
        })
      }
    },

    async renameWorkspace(id = this.workspaceDropdownId) {
      const workspace = await workspacesService.getWorkspace(id)

      const name = await dialogService.prompt({
        action: 'Rename',
        input: workspace.name,
        required: true
      })

      if (name) {
        await workspacesService.renameWorkspace(workspace, name)

        history.replaceState(
          {},
          '',
          window.location.href.replace(this.currentWorkspace.id, workspace.id)
        )

        await this.getWorkspaces()
      }
    },

    // lists what the file will hold, then downloads it
    async exportDatabase() {
      const tables = await workspacesService.getBackupTables()
      const current = workspacesService.workspace
      const BackupDialog = (await import('./BackupDialog.vue')).default

      if (
        await dialogService.openAsPromise(BackupDialog, {
          title: 'Export a backup',
          intro: 'One file with everything saved on this device:',
          sections: summarizeTables(tables, current && current.id),
          excluded:
            'Not included: the exchanges’ market lists (downloaded again when needed).',
          ok: 'Download backup',
          okIcon: 'icon-download'
        })
      ) {
        return workspacesService.exportDatabase()
      }
    },

    async reset() {
      if (
        await dialogService.confirm({
          title: 'Reset everything?',
          message:
            'Everything will be removed and reset to default including:\n' +
            '- Your workspaces\n' +
            '- Your settings\n\n' +
            '... and everything else!',
          ok: 'Reset',
          okIcon: null,
          okClass: '-red'
        })
      ) {
        try {
          await workspacesService.reset()
        } finally {
          window.location.reload()
        }
      }
    },

    ago(timestamp) {
      return ago(timestamp)
    },

    toggleWorkspaceDropdown(event, workspaceId) {
      if (this.workspaceDropdownTrigger) {
        this.workspaceDropdownTrigger = null
      } else {
        this.workspaceDropdownTrigger = event.currentTarget
        this.workspaceDropdownId = workspaceId
      }
    }
  }
}
</script>

<style lang="scss">
.settings-tab {
  padding: 1rem;
}

.settings-charts {
  align-items: center;

  &__count {
    color: var(--theme-color-50);
    font-weight: 400;
  }

  // no room for another chart (a click says why)
  .btn.-full {
    opacity: 0.45;
  }
}

.settings-footer__version {
  opacity: 0.75;
  line-height: 1;
  position: relative;
  top: -0.5rem;
  left: 0.25rem;
  align-self: center;
}

.workspaces__list {
  width: 100%;

  tr.-current .workspaces__name {
    font-weight: 600;
  }
}

// phones: the update time goes under the name (the "Current" pill keeps
// its room)
.workspaces__updated {
  &.-below {
    display: none;
  }

  @media screen and (max-width: 480px) {
    &.-column {
      display: none;
    }

    &.-below {
      display: block;
      margin-top: 0.125rem;
    }
  }
}

.workspaces__current {
  margin-left: var(--space-2);
  padding: 1px var(--space-2);
  border-radius: 999px;
  font-size: var(--text-xs);
  color: var(--theme-accent-base);
  border: 1px solid var(--theme-accent-base);
}
</style>
