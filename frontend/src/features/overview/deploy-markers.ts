export interface DeployMarker {
  id: string
  version: string
  note: string | null
  deployed_at: string
}

export function deployMarkerVersionLabel(version: string): string {
  if (/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(version)) return version.slice(0, 7)
  return version.length > 12 ? `${version.slice(0, 11)}…` : version
}

export function deployMarkerTooltip(marker: DeployMarker): string {
  return `Version: ${marker.version}\nNote: ${marker.note ?? 'No note'}`
}
