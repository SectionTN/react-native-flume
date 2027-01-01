// React Native's findNodeHandle takes a component or an object with the tag of a view, which it reads by this name.
export function withTag<T extends object>(handle: T, view: () => unknown): T {
  return Object.defineProperty(handle, '__nativeTag', {
    get: () => (view() as { __nativeTag?: number } | null | undefined)?.__nativeTag,
  });
}
