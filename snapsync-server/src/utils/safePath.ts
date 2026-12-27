import path from 'path'

/**
 * Resolves `segments` against `baseDir` and guarantees the result stays
 * inside `baseDir`. Throws on path traversal (`..`, absolute segments,
 * symlinks cannot be caught here, but any escape is rejected).
 */
export function resolveSafePath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir)
  const resolved = path.resolve(resolvedBase, ...segments)
  const rel = path.relative(resolvedBase, resolved)
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Invalid path: escapes base directory`)
  }
  return resolved
}

/** Validates a user-supplied path segment is a single, safe filename/segment. */
export function isSafeSegment(segment: string): boolean {
  if (!segment || segment === '.' || segment === '..') return false
  if (segment.includes('/') || segment.includes('\\')) return false
  return true
}
