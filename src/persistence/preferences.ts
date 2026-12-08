import { defaultLibraries, readLibrarySelection, type LibraryId } from '../core/palette-libraries'

export const MODEL_SETTINGS_PATH = '/api/aidraw/model-settings'
const preferenceKey = 'aidraw-workspace-preferences'
const legacyThemeKey = 'aidraw-workspace-theme'
const shapeLibraryVersion = 2

export type ThemeChoice = 'light' | 'dark' | 'system'
export type SendShortcut = 'enter' | 'modifier'
export type ExportPreferences = { format: 'png' | 'svg'; scale: 1 | 2 | 3; transparent: boolean }
export type Preferences = {
  theme: ThemeChoice
  sendShortcut: SendShortcut
  grid: boolean
  snap: boolean
  shapeLibraries: LibraryId[]
  export: ExportPreferences
}

export const defaultPreferences: Preferences = {
  theme: 'dark',
  sendShortcut: 'enter',
  grid: true,
  snap: true,
  shapeLibraries: defaultLibraries,
  export: { format: 'png', scale: 2, transparent: false },
}

export function readPreferences(): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(preferenceKey) ?? 'null')
    const theme = value?.theme ?? localStorage.getItem(legacyThemeKey)
    const libraries = value?.shapeLibraryVersion === undefined && Array.isArray(value?.shapeLibraries)
      ? value.shapeLibraries.map((id: unknown) => id === 'flowchart' ? 'flowchartSymbols' : id)
      : value?.shapeLibraries
    return {
      theme: theme === 'light' || theme === 'system' ? theme : 'dark',
      sendShortcut: value?.sendShortcut === 'modifier' ? 'modifier' : 'enter',
      grid: typeof value?.grid === 'boolean' ? value.grid : defaultPreferences.grid,
      snap: typeof value?.snap === 'boolean' ? value.snap : defaultPreferences.snap,
      shapeLibraries: readLibrarySelection(libraries),
      export: {
        format: value?.export?.format === 'svg' ? 'svg' : 'png',
        scale: value?.export?.scale === 1 || value?.export?.scale === 3 ? value.export.scale : 2,
        transparent: value?.export?.transparent === true,
      },
    }
  } catch {
    return defaultPreferences
  }
}

export function persistPreferences(value: Preferences) {
  try {
    localStorage.setItem(preferenceKey, JSON.stringify({ ...value, shapeLibraryVersion }))
    return true
  } catch {
    return false
  }
}

export function shouldSendChat(
  key: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'isComposing' | 'keyCode'>,
  shortcut: SendShortcut,
) {
  return (
    key.key === 'Enter' &&
    !key.shiftKey &&
    !key.altKey &&
    !key.isComposing &&
    key.keyCode !== 229 &&
    (shortcut === 'enter' || key.ctrlKey || key.metaKey)
  )
}
