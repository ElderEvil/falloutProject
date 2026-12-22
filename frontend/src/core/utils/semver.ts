/** Compare dotted numeric versions: negative when `a` precedes `b`, zero when equal, positive when after. */
export function compareSemver(a: string, b: string): number {
  const [aMajor, aMinor = 0, aPatch = 0] = a.split('.').map(Number)
  const [bMajor, bMinor = 0, bPatch = 0] = b.split('.').map(Number)
  return aMajor - bMajor || aMinor - bMinor || aPatch - bPatch
}
