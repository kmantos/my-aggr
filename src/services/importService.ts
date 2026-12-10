import { Preset } from '@/types/types'
import dialogService from './dialogService'
import workspacesService from './workspacesService'
import SettingsImportConfirmation from '../components/settings/ImportConfirmation.vue'
import BackupDialog from '../components/settings/BackupDialog.vue'
import { summarizeTables } from '@/utils/backupSummary'
import store from '@/store'
import notificationService from './notificationService'
import { PaneType } from '../store/panes'
import { IndicatorSettings } from '@/store/panesSettings/chart'
import { SeriesOptions, SeriesOptionsMap } from 'lightweight-charts'

interface ExportedIndicator {
  name: string
  data: IndicatorSettings & { presets: Preset[] }
}

class ImportService {
  getJSON(file: File) {
    return new Promise<any>((resolve, reject) => {
      const reader = new FileReader()

      reader.onload = event => {
        try {
          const json = JSON.parse(event.target.result as string)

          resolve(json)
        } catch (error) {
          reject(error)
        }
      }

      reader.readAsText(file)
    }).catch(() => {
      throw new Error('Unable to read file')
    })
  }

  async importPreset(file: File, presetType?: string) {
    const preset: Preset = await this.getJSON(file)

    if (!preset.data) {
      throw new Error('Preset is empty')
    }

    const type = preset.name.split(':')[0]
    const isPresetAPane = Object.values(PaneType).includes(type as PaneType)

    await workspacesService.savePreset(preset, presetType)

    if (isPresetAPane) {
      store.dispatch('panes/addPane', {
        type: preset.type,
        settings: preset.data,
        markets: preset.markets
      })
    }

    store.dispatch('app/showNotice', {
      title: `Imported ${preset.name} as preset for ${type}`,
      type: 'info'
    })

    return preset
  }

  async importWorkspace(file: File) {
    const workspace = await this.getJSON(file)

    if (!workspace.id || !workspace.name || !workspace.states) {
      throw new Error('Unrecognized workspace file')
    }

    if (Object.keys(workspace.states).length === 0) {
      throw new Error('Workspace seems empty')
    }

    if (
      (await workspacesService.getWorkspace(workspace.id)) &&
      !(await dialogService.confirm({
        message: `Workspace "${workspace.id}" already exists`,
        ok: 'Import anyway',
        cancel: 'Annuler'
      }))
    ) {
      return
    }

    if (
      await dialogService.openAsPromise(SettingsImportConfirmation, {
        workspace
      })
    ) {
      await workspacesService.addAndSetWorkspace(workspace)

      store.dispatch('app/showNotice', {
        title: `Imported workspace ${workspace.name}`,
        type: 'info'
      })

      return workspace
    }

    return null
  }

  async importIndicator(
    json: ExportedIndicator,
    { save = false, addToChart = false, openLibrary = false }
  ) {
    const name = json.name.replace(/^indicators?:/, '')
    const now = Date.now()
    let indicator: IndicatorSettings = {
      id: null,
      name,
      displayName: json.data.displayName || name,
      script: json.data.script || '',
      options:
        json.data.options || ({} as SeriesOptions<keyof SeriesOptionsMap>),
      description: json.data.description || null,
      createdAt: json.data.createdAt || now,
      updatedAt: json.data.updatedAt || json.data.createdAt || now,
      preview: json.data.preview || null
    }

    openLibrary =
      dialogService.mountedComponents['indicator-library'] || openLibrary

    if (save || openLibrary) {
      indicator = await workspacesService.saveIndicator(indicator)
    }

    if (indicator.id && json.data.presets) {
      for (const preset of json.data.presets) {
        await workspacesService.savePreset({
          ...preset,
          name: preset.name.replace(
            `:${json.data.libraryId}:`,
            `:${indicator.id}:`
          )
        })
      }
    }

    if (openLibrary) {
      if (!dialogService.isDialogOpened('indicator-library')) {
        dialogService.open(
          (await import('@/components/indicators/IndicatorLibraryDialog.vue'))
            .default,
          {},
          'indicator-library'
        )
      }

      const indicatorLibraryDialog =
        dialogService.mountedComponents['indicator-library']

      store.dispatch('app/showNotice', {
        title: `indicator "${indicator.id}" imported successfully`
      })

      if (indicatorLibraryDialog) {
        indicatorLibraryDialog.setSelection(indicator)
      }
    }

    if (addToChart) {
      const paneId = store.getters['panes/getFocusedPaneId']('chart')

      if (paneId) {
        store.dispatch(paneId + '/addIndicator', indicator)
      }
    }
  }

  async importAnything(file: File) {
    // some phones give .json files no type
    if (
      file.type === 'application/json' ||
      file.type === 'text/plain' ||
      /\.(json|txt)$/i.test(file.name)
    ) {
      const json = await this.getJSON(file)

      if (!notificationService.hasDismissed('import-security-warning')) {
        if (
          !(await dialogService.confirm({
            title: 'Security Warning',
            message: `⚠️ Proceed with <strong>Caution</strong>!<br><br>
            <p>Importing a custom script into Crypto poses security risks and Crypto is not liable for any consequences; ensure you trust the source and understand the risks before proceeding.</p>`,
            ok: `Accept and Proceed`,
            requireScroll: true,
            html: true
          }))
        ) {
          return
        }

        notificationService.dismiss('import-security-warning')
      }

      if (json.formatName) {
        await this.importDatabase(file, json)
      } else if (json.type && json.data) {
        if (!(await this.confirmSingleFile(file, json))) {
          return
        }

        if (json.type === 'indicator' && json.name.split(':').length < 3) {
          this.importIndicator(json, {
            addToChart: true
          })
        } else {
          await this.importPreset(file)
        }
      } else {
        await this.importWorkspace(file)
      }
    }
  }

  // an indicator or a preset file: what it is, before adding it
  async confirmSingleFile(file: File, json: any) {
    const isIndicator = json.type === 'indicator'
    const name = String(json.data.displayName || json.name || file.name)
      .split(':')
      .pop()
    const lines = isIndicator
      ? (json.data.script || '').split('\n').filter(line => line.trim()).length
      : 0

    return dialogService.openAsPromise(BackupDialog, {
      title: isIndicator ? 'Import an indicator' : 'Import a preset',
      intro: `${file.name} holds:`,
      sections: [
        {
          icon: isIndicator ? 'icon-stamp' : 'icon-save',
          title: isIndicator ? 'Indicator' : 'Preset',
          items: [
            name,
            ...(isIndicator
              ? [`Script of ${lines} line${lines === 1 ? '' : 's'}`]
              : [`For ${String(json.name || '').split(':')[0] || 'charts'}`]),
            ...(json.data.description ? [json.data.description] : [])
          ]
        }
      ],
      ok: isIndicator ? 'Add to the chart' : 'Import',
      okIcon: 'icon-upload'
    })
  }

  /**
   * backup (Settings > Workspaces > Export): replaces everything, then opens
   * the backup's last updated workspace
   */
  async importDatabase(file: File, json: any) {
    const id = getLastWorkspaceId(json)

    if (!id) {
      throw new Error('This backup has no workspace')
    }

    // what the backup holds, and that it replaces what is here now
    if (
      !(await dialogService.openAsPromise(BackupDialog, {
        title: 'Import a backup',
        intro: `${file.name} holds:`,
        sections: summarizeTables(getBackupTables(json)),
        warning:
          'Replaces everything on this device: workspaces, charts, indicators, presets, alerts and settings. Export a backup first if you may want them back.',
        ok: 'Replace and import',
        okIcon: 'icon-upload',
        okClass: '-red'
      }))
    ) {
      return
    }

    await import('dexie')
    const { importDB } = await import('dexie-export-import')

    await workspacesService.reset()

    const db = await importDB(file)

    db.close()

    // the app opens this workspace (url first, then last one opened)
    localStorage.setItem('workspace', id)

    setTimeout(() => {
      if (workspacesService.urlStrategy === 'hash') {
        history.replaceState(
          null,
          '',
          location.pathname + location.search + '#' + id
        )
        location.reload()
      } else {
        location.href = '/' + id
      }
    }, 250)
  }
}

// id of the backup's last updated workspace (dexie export format)
// rows of each table of a backup file
function getBackupTables(json: any): { [name: string]: any[] } {
  const tables = {}

  for (const table of (json && json.data && json.data.data) || []) {
    tables[table.tableName] = table.rows || []
  }

  return tables
}

function getLastWorkspaceId(json: any): string {
  const tables = (json && json.data && json.data.data) || []
  const table = tables.find(table => table.tableName === 'workspaces')
  const workspaces = ((table && table.rows) || []).filter(
    workspace => workspace && workspace.id
  )

  workspaces.sort(
    (a, b) =>
      (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
  )

  return workspaces.length ? workspaces[0].id : null
}

export default new ImportService()
