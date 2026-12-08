export const publicationTabs = ['SKILL', 'PLUGIN', 'SOFTWARE', 'MCP'] as const
export type PublicationTab = (typeof publicationTabs)[number]
export type PackagePublicationType = Exclude<PublicationTab, 'MCP'>

export function publicationTab(value: unknown): PublicationTab | undefined {
  return publicationTabs.find(tab => tab === value)
}
