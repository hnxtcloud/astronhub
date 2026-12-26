export const publicationTabs = ['SKILL', 'PLUGIN', 'SOFTWARE', 'MCP'] as const
export type PublicationTab = (typeof publicationTabs)[number]
export type PackagePublicationType = Exclude<PublicationTab, 'MCP'>

/** 类型筛选值：`ALL` 表示不按类型过滤，其余与发布类型一一对应。 */
export const publicationTypeFilters = ['ALL', ...publicationTabs] as const
export type PublicationTypeFilter = (typeof publicationTypeFilters)[number]

export function publicationTab(value: unknown): PublicationTab | undefined {
  return publicationTabs.find(tab => tab === value)
}

export function publicationTypeFilter(value: unknown): PublicationTypeFilter {
  return publicationTypeFilters.find(filter => filter === value) ?? 'ALL'
}
