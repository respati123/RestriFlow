type HistoryCommit = { id: string; parentIds: string[] }

// How many commits a pull would bring: those the head has and the base does not. Null when the head is not listed.
export function commitsBehind(commits: HistoryCommit[], headId: string, baseId: string | null): number | null {
  const parents = new Map(commits.map((commit) => [commit.id, commit.parentIds]))
  if (!parents.has(headId)) return null
  const reachable = (start: string): Set<string> => {
    const seen = new Set<string>()
    const queue = [start]
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (seen.has(id)) continue
      seen.add(id)
      queue.push(...(parents.get(id) ?? []))
    }
    return seen
  }
  const have = baseId ? reachable(baseId) : new Set<string>()
  return [...reachable(headId)].filter((id) => parents.has(id) && !have.has(id)).length
}
