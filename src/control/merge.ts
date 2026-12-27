const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

export const isSame = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => isSame(item, b[index]))
  if (!isObject(a) || !isObject(b)) return a === b
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && isSame(a[key], b[key]))
}

/** `onto` with only what was edited between `before` and `after`. */
export function withEdits<T>(onto: T, before: T, after: T): T {
  const merge = (onto: unknown, before: unknown, after: unknown): unknown => {
    if (isSame(before, after)) return onto
    if (isObject(onto) && isObject(before) && isObject(after)) return { ...onto, ...Object.fromEntries(Object.keys(after).map((key) => [key, merge(onto[key], before[key], after[key])])) }
    if (Array.isArray(onto) && Array.isArray(before) && Array.isArray(after) && onto.length === before.length && before.length === after.length)
      return after.map((item, index) => merge(onto[index], before[index], item))
    return after
  }
  return merge(onto, before, after) as T
}
