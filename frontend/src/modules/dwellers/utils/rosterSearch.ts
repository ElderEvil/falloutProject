export interface NamedDweller {
  first_name?: string | null
  last_name?: string | null
}

/** Keeps dwellers whose full name contains the query, ignoring case and surrounding whitespace. */
export function filterDwellersByName<T extends NamedDweller>(dwellers: T[], query: string): T[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return dwellers
  return dwellers.filter((dweller) =>
    [dweller.first_name, dweller.last_name]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(needle)
  )
}
