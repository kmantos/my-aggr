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
        <tab name="charts">Charts</tab>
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
              </td>
              <td class="table-min text-nowrap text-color-50">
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

    <div v-if="tab === 'data'" class="settings-tab">
      <div class="settings-section">
        <div class="settings-section__title">Trades</div>
        <div class="form-group column">
          <label
            class="checkbox-control -aggr -auto flex-grow-1"
            title="Granularity preference"
            v-tippy="{ placement: 'left', boundary: 'window' }"
          >
            <input
              type="checkbox"
              class="form-control"
              :checked="true"
              @click.prevent="$store.commit('settings/TOGGLE_AGGREGATION')"
            />
            <div :on="aggregationLengthLabel" off="No aggregation"></div>
            <span v-if="aggregationLength < 0">
              <strong>RAW</strong> trades
              <i
                class="icon-info"
                v-tippy="{ followCursor: true, distance: 32 }"
                title="Will pull Binance tick data"
              ></i>
            </span>
            <span v-else-if="aggregationLength">
              {{ aggregationLengthLabel }} aggregation
              <i
                class="icon-info"
                v-tippy="{ followCursor: true, distance: 32 }"
                :title="`Will pull aggregated data <br>so that 1 tick = ${aggregationLength}ms`"
              ></i>
            </span>
            <span v-else>
              No aggregation
              <i
                class="icon-info"
                v-tippy="{ followCursor: true, distance: 32 }"
                title="Will pull aggregated Binance data but won't aggregate on top of it"
              ></i>
            </span>
          </label>
        </div>
        <p v-if="aggregationLength < 0" class="form-feedback mt4">
          <i class="icon-warning"></i> Processing raw data eats up CPU power
        </p>

        <div class="form-group mt8 mb8">
          <label
            class="checkbox-control -auto"
            :title="
              calculateSlippage === 'price'
                ? 'Show slippage in $'
                : calculateSlippage === 'bps'
                  ? 'Show slippage in basis point (bps)'
                  : 'Slippage disabled'
            "
            v-tippy="{ placement: 'left', boundary: 'window' }"
          >
            <input
              type="checkbox"
              class="form-control"
              :checked="calculateSlippage"
              @change="$store.commit('settings/TOGGLE_SLIPPAGE')"
            />
            <div>
              <span v-if="calculateSlippage === 'price'">
                change <i class="icon-dollar"></i>
              </span>
              <span v-if="calculateSlippage === 'bps'">
                bps <i class="icon-bps"></i>
              </span>
            </div>
            <span>Show Slippage</span>
          </label>
        </div>

        <div class="form-group">
          <label
            class="checkbox-control checkbox-control-input -auto"
            v-tippy="{ placement: 'left', boundary: 'window' }"
            title="Size display preference"
          >
            <input
              type="checkbox"
              class="form-control"
              :checked="preferQuoteCurrencySize"
              @change="
                $store.commit(
                  'settings/SET_QUOTE_AS_PREFERED_CURRENCY',
                  $event.target.checked
                )
              "
            />
            <span>Size in</span>
            <div on="quote currency" off="base currency"></div>
            <span>
              <span class="text-success">
                (<i class="icon-currency"></i>)
              </span>
            </span>
          </label>
        </div>
      </div>
    </div>

    <div v-if="tab === 'charts'" class="settings-tab">
      <charts-settings />
    </div>

    <div v-if="tab === 'status'" class="settings-tab">
      <status-settings />
    </div>

    <div v-if="tab === 'general'" class="settings-tab">
      <div class="settings-section">
        <div class="settings-section__title">Sound</div>
        <audio-settings />
      </div>
      <div class="settings-section">
        <div class="settings-section__title">Appearance</div>
        <div class="form-group column">
          <color-picker-control
            :value="backgroundColor"
            label="Background color"
            @input="$store.dispatch('settings/setBackgroundColor', $event)"
          ></color-picker-control>
          <label class="-fill -center ml8">Background color</label>
        </div>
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
import ColorPickerControl from '../framework/picker/ColorPickerControl.vue'
import Tabs from '@/components/framework/Tabs.vue'
import Tab from '@/components/framework/Tab.vue'
import Btn from '@/components/framework/Btn.vue'
import importService from '@/services/importService'
import workspacesService from '@/services/workspacesService'

import DialogMixin from '@/mixins/dialogMixin'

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
    ColorPickerControl,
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

    settings() {
      return this.$store.state.settings.settings
    },

    backgroundColor() {
      return this.$store.state.settings.backgroundColor
    },

    aggregationLength() {
      return this.$store.state.settings.aggregationLength
    },

    aggregationLengthLabel() {
      if (this.aggregationLength < 0) {
        return 'RAW'
      }

      return this.aggregationLength + 'ms'
    },

    preferQuoteCurrencySize() {
      return this.$store.state.settings.preferQuoteCurrencySize
    },

    calculateSlippage() {
      return this.$store.state.settings.calculateSlippage
    }
  },

  async created() {
    await this.getWorkspaces()
  },

  methods: {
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

    async exportDatabase() {
      return workspacesService.exportDatabase()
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

.settings-footer__version {
  opacity: 0.75;
  line-height: 1;
  position: relative;
  top: -0.5rem;
  left: 0.25rem;
  align-self: center;
}

.settings-section {
  padding: var(--space-4);
  border: 1px solid var(--border-soft);
  border-radius: var(--radius-lg);

  &.-danger {
    border-color: rgba(255, 123, 120, 0.35);
  }

  & + & {
    margin-top: var(--space-4);
  }

  &__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: var(--space-2);
  }

  &__title {
    font-weight: 600;
    margin-bottom: var(--space-2);
  }

  .form-group:last-child,
  .form-feedback:last-child {
    margin-bottom: 0;
  }

  &__text {
    margin: 0 0 var(--space-3);
    color: var(--theme-color-50);
    font-size: var(--text-sm);
  }
}

.workspaces__list {
  width: 100%;

  tr.-current .workspaces__name {
    font-weight: 600;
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
