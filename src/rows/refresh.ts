import { isDev } from '../dev';

// Fast Refresh for the rows. React refreshes the trees of its own renderers only, so this follows the call it gets after a save.

type Refresh = {
  getFamilyByType: (type: unknown) => { current: unknown } | undefined;
  performReactRefresh: () => unknown;
};
const scope = globalThis as Record<string, unknown>;
const refresh = (
  isDev ? scope[`${scope.__METRO_GLOBAL_PREFIX__ ?? ''}__ReactRefresh`] : undefined
) as Refresh | undefined;

// The newest version of a component of the app.
export const latest = (type: unknown): unknown => refresh?.getFamilyByType(type)?.current ?? type;

// Weakly, since a list that is gone does not say so.
const drawn = new Set<WeakRef<{ refresh: () => void }>>();
let listens = false;

// Refreshes a root for as long as something else holds it.
export function refreshes(root: { refresh: () => void }): void {
  if (refresh === undefined) return;
  drawn.add(new WeakRef(root));
  if (listens) return;
  listens = true;
  const { performReactRefresh } = refresh;
  refresh.performReactRefresh = () => {
    const result = performReactRefresh();
    for (const each of drawn) {
      const known = each.deref();
      if (known === undefined) drawn.delete(each);
      else known.refresh();
    }
    return result;
  };
}
