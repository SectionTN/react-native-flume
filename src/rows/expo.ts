import type { Fiber, HostNode } from './renderer';

// The views of Expo Modules. The component around each of them looks up its native view when it mounts and passes on more than the
// view reads, so what counts is what the app does with it.

const PREFIX = 'ViewManagerAdapter_';
export const isExpo = (type: string) => type.startsWith(PREFIX);

type Config = { validAttributes?: object; directEventTypes?: object } | null | undefined;
type Expo = {
  __expo_app_identifier__?: string;
  getViewConfig?: (module: string, view?: string) => Config;
};
const expo = () => (globalThis as { expo?: Expo }).expo;

// Views whose own component keeps a ref to them, and the events it asks each of them for on behalf of the app.
const KEPT: Record<string, readonly string[]> = {
  ExpoImage: ['onLoadStart', 'onLoad', 'onLoadEnd', 'onProgress', 'onError', 'onDisplay'],
  ExpoBlur_ExpoBlurView: [],
};

// A view that only draws something behind the views in it.
export const isBackdrop = (type: string) => isExpo(type) && nameOf(type) === 'ExpoLinearGradient';

// As the module registered it. An app inside of Expo Go has its number at the end.
export function nameOf(type: string): string {
  const app = expo()?.__expo_app_identifier__;
  const name = type.slice(PREFIX.length);
  return app && name.endsWith(`_${app}`) ? name.slice(0, -app.length - 1) : name;
}

const components = function* (from: Fiber | null) {
  for (let at = from; at !== null && typeof at.type !== 'string'; at = at.return) yield at;
};

// Whether the app can call the view: through a ref to the component around it, or to one that keeps such a ref itself.
export function hasCaller(node: HostNode): boolean {
  const [adapter, ...above] = components(node.fiber.return);
  if (adapter?.ref == null) return false;
  return !(nameOf(node.type) in KEPT) || above.some((each) => each.ref != null);
}

// Whether a prop reaches the view, as React Native tells from the view's config. An event that only the component wants does not.
export function reaches(node: HostNode, key: string, known: Config): boolean {
  if (typeof node.props[key] === 'function') {
    const events = KEPT[nameOf(node.type)];
    if (events?.includes(key) !== true) return true;
    const [, ...above] = components(node.fiber.return);
    return above.some((each) =>
      events.some((event) => typeof each.memoizedProps?.[event] === 'function'),
    );
  }
  return known?.validAttributes === undefined || key in known.validAttributes;
}

const configs = new Map<string, Config>();
export function configOf(type: string): Config {
  if (!configs.has(type)) {
    const [module = '', ...view] = nameOf(type).split('_');
    const name = view.length > 0 ? view.join('_') : undefined;
    configs.set(type, expo()?.getViewConfig?.(module, name));
  }
  return configs.get(type);
}

// The component keeps the tag it found, which is of no view while the row is a cell.
export function tellTag(node: HostNode, view: { __nativeTag?: number; _nativeTag?: number }): void {
  const instance = node.fiber.return?.stateNode as { nativeTag?: unknown } | null | undefined;
  if (instance != null && 'nativeTag' in instance)
    instance.nativeTag = view.__nativeTag ?? view._nativeTag ?? null;
}
