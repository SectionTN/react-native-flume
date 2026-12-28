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

const drawn = new Set<{ refresh: () => void }>();
let listens = false;

// Refreshes what draws until it is given back with false.
export function refreshes(root: { refresh: () => void }, draws: boolean): void {
  if (refresh === undefined) return;
  if (!draws) drawn.delete(root);
  else drawn.add(root);
  if (listens) return;
  listens = true;
  const { performReactRefresh } = refresh;
  refresh.performReactRefresh = () => {
    const result = performReactRefresh();
    for (const each of drawn) each.refresh();
    return result;
  };
}
