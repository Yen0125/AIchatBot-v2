const key = 'moru-preferences'

export interface Preferences {
  startInTeams: boolean
  teamSource: 'local' | 'teamflow'
  collapseSidebar: boolean
}

const defaults: Preferences = { startInTeams: false, teamSource: 'local', collapseSidebar: true }

export function loadPreferences(): Preferences {
  try {
    const stored: Partial<Preferences> | null = JSON.parse(localStorage.getItem(key) ?? 'null')
    return {
      startInTeams: stored?.startInTeams === true,
      teamSource: stored?.teamSource === 'teamflow' ? 'teamflow' : 'local',
      collapseSidebar: stored?.collapseSidebar !== false,
    }
  } catch {
    return { ...defaults }
  }
}

export function savePreferences(preferences: Preferences) {
  try {
    localStorage.setItem(key, JSON.stringify(preferences))
  } catch {
    // The current page still uses the selected preferences if browser storage is unavailable.
  }
}
