import type { ReactNode } from 'react';
import * as React from 'react';
import { isDev } from '../dev';
import { latest, refreshes } from './refresh';

// Runs React components outside of React's own renderer, for the rows of a list. It renders at once and never in parts, so there is one
// tree and no copy of it. The order of effects, refs and lifecycles is React's.

type Props = Record<string, unknown>;
type AnyFunction = (...args: unknown[]) => unknown;
type AnyContext = { $$typeof: symbol; _currentValue: unknown };

// What becomes of the views of the components. Nodes are made while rendering, and changed is told after each commit.
export type Host<Node, Text> = {
  createNode: (type: string, props: Props, unit: Unit) => Node;
  createText: (text: string) => Text;
  updateNode: (node: Node, props: Props) => void;
  updateText: (node: Text, text: string) => void;
  setChildren: (node: Node, children: (Node | Text)[]) => void;
  setRootChildren: (children: (Node | Text)[]) => void;
  setHidden: (node: Node | Text, hidden: boolean) => void;
  // What a ref to a node gets.
  instanceOf: (node: Node) => unknown;
  committed: () => void;
  // An error that no boundary took.
  report: (error: unknown) => void;
};

type AnyHost = Host<unknown, unknown>;

const HOST = 5;
const TEXT = 6;
const ROOT = 3;
const FUNCTION = 0;
const FORWARD = 11;
const CLASS = 1;
const PROVIDER = 10;
const CONSUMER = 9;
const GROUP = 7;
const SUSPENSE = 13;
const ACTIVITY = 31;

const symbol = (name: string) => Symbol.for(`react.${name}`);
const ELEMENT = Symbol.for('react.transitional.element');
const PORTAL = symbol('portal');
const FRAGMENT = symbol('fragment');
const CONTEXT = symbol('context');
const CONSUMER_TYPE = symbol('consumer');
const FORWARD_REF = symbol('forward_ref');
const MEMO = symbol('memo');
const LAZY = symbol('lazy');
const SUSPENSE_TYPE = symbol('suspense');
const ACTIVITY_TYPE = symbol('activity');
const EMPTY_CACHE = symbol('memo_cache_sentinel');
// Types that only group what is in them here.
const GROUPS = new Set<unknown>([
  FRAGMENT,
  symbol('strict_mode'),
  symbol('profiler'),
  symbol('suspense_list'),
  symbol('view_transition'),
]);

type Shared = {
  H: object | null;
  A: object | null;
  T: object | null;
  S: ((transition: object, result: unknown) => void) | null;
  actQueue?: ((didTimeout: boolean) => null)[] | null;
};
const shared = (
  React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: Shared }
).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE as Shared;

// False for a React whose hooks this does not know how to answer.
export const knowsReact = shared != null && 'H' in shared && 'A' in shared;

type Update = {
  action: unknown;
  eager: boolean;
  next: unknown;
  // It was made in a transition.
  late: boolean;
};
type StateHook = {
  is: 'state';
  value: unknown;
  reducer: AnyFunction;
  queue: Update[] | null;
  // The first update that waits for an action and all after it, with the value they start from.
  rest: Update[] | null;
  base: unknown;
  dispatch: AnyFunction;
  // In development, the plain value it started with.
  first?: unknown;
};
type Phase = 'insertion' | 'layout' | 'passive';
type EffectHook = {
  is: Phase;
  create: AnyFunction;
  deps: readonly unknown[] | null | undefined;
  // What the last render asked for, taken over when it is committed.
  next: { create: AnyFunction; deps: readonly unknown[] | null | undefined } | null;
  destroy: AnyFunction | null;
  // It ran, and its cleanup did not.
  on: boolean;
};
type MemoHook = { is: 'memo'; value: unknown; deps: readonly unknown[] | null | undefined };
type EventHook = { is: 'event'; run: AnyFunction; next: AnyFunction | null; call: AnyFunction };
type StoreHook = { is: 'store'; value: unknown; read: () => unknown; next: (() => unknown) | null };
type RefHook = { current: unknown; is?: undefined };
type Hook = StateHook | EffectHook | MemoHook | EventHook | StoreHook | RefHook;

type Scope = { context: AnyContext; value: unknown; readers: Set<Unit>; up: Scope | null };

type ClassUpdate = {
  late: boolean;
  payload: unknown;
  done?: AnyFunction | null;
  replaces: boolean;
  forces: boolean;
};
type Instance = {
  props: Props;
  state: unknown;
  context: unknown;
  refs: object;
  updater: object;
  _reactInternals: Unit;
  render: () => ReactNode;
} & Partial<Record<string, AnyFunction>>;
type ClassPart = {
  instance: Instance;
  // The props of the element that the ones of the instance were made from.
  given: Props;
  queue: ClassUpdate[];
  done: AnyFunction[];
  // Of the last commit, for componentDidUpdate.
  before: { props: Props; state: unknown; snapshot?: unknown } | null;
  mounted: boolean;
  caught: unknown[];
};

const NONE: Unit[] = [];
const NO_PROPS: Props = {};

// One component, view or text in the tree. The names other code reads are the ones of React's fibers.
export class Unit {
  // The component a consumer sees, which is the inner one of a memo around a function.
  type: unknown = null;
  key: string | null = null;
  index = 0;
  // Its place among the children it was last drawn with.
  slot = 0;
  props: Props = NO_PROPS;
  ref: unknown = null;
  refCleanup: unknown = null;
  readonly alternate = null;
  children: Unit[] = NONE;
  node: unknown = null;
  hooks: Hook[] | null = null;
  part: ClassPart | null = null;
  // The element it was drawn from. The same one again changes nothing.
  element: unknown = null;
  // The type in the element, and the comparison of a memo.
  elementType: unknown = null;
  compare: ((a: Props, b: Props) => boolean) | null = null;
  scope: Scope | null = null;
  reads: Scope[] | null = null;
  provides: Scope | null = null;
  memoCache: unknown[][] | null = null;
  dirty = false;
  // Its last render did not finish, so the same element is no reason to skip it.
  stale = false;
  gone = false;
  // Waits in the list of the commit.
  touched = false;
  refChanged = false;
  oldRef: unknown = null;
  // Its ref has its view.
  refOn = false;
  // Of a Suspense: shows its fallback. Of an Activity: hidden.
  covered = false;
  // Of a Suspense: its content was on screen once, and what it waits for.
  shown = false;
  waits: WeakSet<object> | null = null;
  kept = false;
  // Its component has just been replaced by Fast Refresh.
  refreshed = false;

  readonly return: Unit | null;

  constructor(
    readonly tag: number,
    parent: Unit | null,
    readonly root: Root,
    readonly depth: number,
  ) {
    this.return = parent;
  }

  get memoizedProps(): Props {
    return this.props;
  }

  // As findNodeHandle walks from a component to its view.
  get child(): Unit | null {
    return this.children[0] ?? null;
  }

  get sibling(): Unit | null {
    return this.return?.children[this.slot + 1] ?? null;
  }

  get stateNode(): unknown {
    return this.tag === CLASS ? this.part?.instance : this.node;
  }
}

// ---- what is rendered now

let unit: Unit | null = null;
let cursor = 0;
let again = false;
// A state, a store or a context gave the running component something new.
let changed = false;

const same = Object.is;

// Lists of two lengths are compared as far as the shorter one goes, as in React.
function equalDeps(
  a: readonly unknown[] | null | undefined,
  b: readonly unknown[] | null | undefined,
): boolean {
  if (!a || !b) return false;
  const length = Math.min(a.length, b.length);
  for (let at = 0; at < length; at++) if (!same(a[at], b[at])) return false;
  return true;
}

function shallowEqual(a: Props, b: Props): boolean {
  if (same(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) if (!Object.hasOwn(b, key) || !same(a[key], b[key])) return false;
  return true;
}

const running = (): Unit => {
  if (unit === null) throw new Error('A hook was called outside of a component.');
  return unit;
};

// Thrown where a refreshed component does not have the hooks it had.
class Restart {}
const isPlain = (value: unknown) =>
  value === null || (typeof value !== 'object' && typeof value !== 'function');
const isAlike = (a: Hook, b: Hook): boolean =>
  a.is === b.is &&
  (a.is !== 'state' || !isPlain((b as StateHook).value) || same(a.first, (b as StateHook).value));

function hookOf<H extends Hook>(make: (owner: Unit) => H): H {
  const owner = running();
  owner.hooks ??= [];
  const at = cursor++;
  const known = owner.hooks[at];
  if (known !== undefined) {
    if (isDev && owner.refreshed && !isAlike(known, make(owner))) throw new Restart();
    return known as H;
  }
  if (isDev && owner.refreshed) throw new Restart();
  const hook = make(owner);
  owner.hooks.push(hook);
  return hook;
}

const basic: AnyFunction = (value, action) =>
  typeof action === 'function' ? (action as AnyFunction)(value) : action;

function dispatch(owner: Unit, hook: StateHook, action: unknown): void {
  if (owner.gone) return;
  if (owner === unit) {
    // Set while it renders: it runs once more before anything else.
    hook.queue ??= [];
    hook.queue.push({ action, eager: false, next: undefined, late: false });
    again = true;
    return;
  }
  const update: Update = { action, eager: false, next: undefined, late: shared.T !== null };
  if (hook.queue === null) {
    if (!update.late && hook.rest === null) {
      try {
        update.next = hook.reducer(hook.value, action);
        update.eager = true;
        if (!owner.dirty && same(update.next, hook.value)) return;
      } catch {
        // It throws again where a boundary can take it.
      }
    }
    hook.queue = [];
  }
  hook.queue.push(update);
  schedule(owner);
}

function stateHook(reducer: AnyFunction, first: () => unknown): StateHook {
  const hook = hookOf<StateHook>((owner) => {
    const made: StateHook = {
      is: 'state',
      value: first(),
      reducer,
      queue: null,
      rest: null,
      base: undefined,
      dispatch: (action) => dispatch(owner, made, action),
    };
    if (isDev && isPlain(made.value)) made.first = made.value;
    return made;
  });
  const { queue } = hook;
  if (queue !== null) {
    hook.queue = null;
    let value = hook.rest === null ? hook.value : hook.base;
    let rest: Update[] | null = null;
    for (const update of hook.rest === null ? queue : hook.rest.concat(queue)) {
      const { action, eager, next, late } = update;
      const waits = late && open > 0;
      if (rest === null && waits) {
        rest = [];
        hook.base = value;
      }
      rest?.push(update);
      if (waits) continue;
      value =
        eager && hook.reducer === reducer && value === hook.value ? next : reducer(value, action);
    }
    if (rest !== null && hook.rest === null) {
      const owner = running();
      atEnd(() => {
        hook.queue ??= [];
        schedule(owner);
      });
    }
    hook.rest = rest;
    if (!same(value, hook.value)) {
      hook.value = value;
      changed = true;
    }
  }
  hook.reducer = reducer;
  return hook;
}

function effect(is: Phase, create: AnyFunction, deps?: readonly unknown[] | null): void {
  const hook = hookOf<EffectHook>(() => ({
    is,
    create,
    deps: undefined,
    next: null,
    destroy: null,
    on: false,
  }));
  if (equalDeps(deps, hook.deps)) {
    // It does not run, but one that was hidden starts again with the newest function.
    hook.create = create;
    hook.next = null;
  } else hook.next = { create, deps };
}

function memo<T>(make: () => T, deps?: readonly unknown[] | null): T {
  const hook = hookOf<MemoHook>(() => ({ is: 'memo', value: make(), deps }));
  if (hook.deps !== deps && !equalDeps(hook.deps, deps)) {
    hook.value = make();
    hook.deps = deps;
  }
  return hook.value as T;
}

function readContext(context: AnyContext): unknown {
  const owner = running();
  let scope = owner.scope;
  while (scope !== null && scope.context !== context) scope = scope.up;
  scope ??= owner.root.scopes.get(context) ?? null;
  if (scope === null) return context._currentValue;
  if (!scope.readers.has(owner)) {
    scope.readers.add(owner);
    owner.reads ??= [];
    owner.reads.push(scope);
  }
  return scope.value;
}

type Thenable = {
  then: (done: AnyFunction, failed: AnyFunction) => unknown;
  status?: 'pending' | 'fulfilled' | 'rejected';
  value?: unknown;
  reason?: unknown;
};
const isThenable = (value: unknown): value is Thenable =>
  value !== null && typeof value === 'object' && typeof (value as Thenable).then === 'function';

// Thrown by a component that waits. No boundary for errors takes it.
class Waiting {
  constructor(readonly promise: Thenable) {}
}

// A promise that is thrown, as libraries did before use().
const asWaiting = (error: unknown) => (isThenable(error) ? new Waiting(error) : error);

function track(promise: Thenable): unknown {
  if (promise.status === 'fulfilled') return promise.value;
  if (promise.status === 'rejected') throw promise.reason;
  if (promise.status === undefined) {
    promise.status = 'pending';
    promise.then(
      (value) => {
        promise.status = 'fulfilled';
        promise.value = value;
      },
      (reason) => {
        promise.status = 'rejected';
        promise.reason = reason;
      },
    );
  }
  throw new Waiting(promise);
}

function readUsable(usable: unknown): unknown {
  if (isThenable(usable)) return track(usable);
  if ((usable as AnyContext | null)?.$$typeof === CONTEXT) return readContext(usable as AnyContext);
  throw new Error(`An unsupported type was passed to use(): ${String(usable)}`);
}

// ---- actions, which can last longer than the function that starts them

// How many still run. They end together, and what a transition set in the meantime shows then, as in React.
let open = 0;
let ends: (() => void)[] = [];

function endAll(): void {
  if (open > 0) return;
  const runs = ends;
  ends = [];
  for (const run of runs) run();
}

function atEnd(run: () => void): void {
  ends.push(run);
  if (open === 0) later(endAll);
}

function follow(result: unknown): void {
  if (!isThenable(result)) return;
  open++;
  const over = () => {
    open--;
    endAll();
  };
  result.then(over, over);
}

// React calls S with what the function given to startTransition returned.
let follows = false;
function followTransitions(): void {
  if (follows) return;
  follows = true;
  const { S: before } = shared;
  shared.S = (transition, result) => {
    before?.(transition, result);
    follow(result);
  };
}

// Sets what has to show at once, also inside of a transition.
function urgently(set: () => void): void {
  const { T: transition } = shared;
  shared.T = null;
  try {
    set();
  } finally {
    shared.T = transition;
  }
}

function transit(run: () => unknown): unknown {
  const before = shared.T;
  const transition = { _updatedFibers: new Set() };
  shared.T = transition;
  try {
    const result = run();
    shared.S?.(transition, result);
    return result;
  } finally {
    shared.T = before;
  }
}

const NO_ACTION = Object.freeze({ pending: false, data: null, method: null, action: null });

const hooks = {
  readContext,
  use: readUsable,
  useContext: readContext,
  useState: (first: unknown) => {
    const hook = stateHook(basic, () =>
      typeof first === 'function' ? (first as AnyFunction)() : first,
    );
    return [hook.value, hook.dispatch];
  },
  useReducer: (reducer: AnyFunction, first: unknown, init?: AnyFunction) => {
    const hook = stateHook(reducer, () => (init === undefined ? first : init(first)));
    return [hook.value, hook.dispatch];
  },
  useRef: (first: unknown) => hookOf<RefHook>(() => ({ current: first })),
  useMemo: memo,
  useCallback: (callback: AnyFunction, deps?: readonly unknown[] | null) =>
    memo(() => callback, deps),
  useEffect: (create: AnyFunction, deps?: readonly unknown[] | null) =>
    effect('passive', create, deps),
  useLayoutEffect: (create: AnyFunction, deps?: readonly unknown[] | null) =>
    effect('layout', create, deps),
  useInsertionEffect: (create: AnyFunction, deps?: readonly unknown[] | null) =>
    effect('insertion', create, deps),
  useImperativeHandle: (
    ref: unknown,
    create: () => unknown,
    deps?: readonly unknown[] | null,
  ): void => {
    const give = () => {
      if (typeof ref === 'function') {
        const cleanup = (ref as AnyFunction)(create());
        return typeof cleanup === 'function' ? cleanup : () => (ref as AnyFunction)(null);
      }
      if (ref == null) return undefined;
      (ref as RefHook).current = create();
      return () => {
        (ref as RefHook).current = null;
      };
    };
    effect('layout', give, deps == null ? null : [...deps, ref]);
  },
  useDebugValue: () => {},
  useId: () =>
    memo(() => {
      const { root } = running();
      root.ids++;
      return `_f_${root.id}_${root.ids.toString(32)}_`;
    }, []),
  useDeferredValue: (value: unknown, first?: unknown) => {
    // The first value shows once, and the real one right after it.
    const [late, set] = hooks.useState(first === undefined) as [boolean, AnyFunction];
    effect('passive', () => void set(true), []);
    return late ? value : first;
  },
  useTransition: () => {
    const [state, set] = hooks.useState(false) as [unknown, AnyFunction];
    const start = memo(
      () => (run: () => unknown) => {
        let last: unknown = false;
        const failed = (error: unknown) => {
          last = { error };
        };
        try {
          const result = transit(() => {
            const given = run();
            // Before anything else hears of its end.
            if (isThenable(given)) given.then(() => {}, failed);
            return given;
          });
          if (!isThenable(result)) return;
          urgently(() => set(true));
          atEnd(() => set(last));
        } catch (error) {
          set({ error });
        }
      },
      [],
    );
    if (typeof state === 'object') throw (state as { error: unknown }).error;
    return [state, start];
  },
  useSyncExternalStore: (subscribe: (listener: () => void) => () => void, read: () => unknown) => {
    const owner = running();
    const value = read();
    const hook = hookOf<StoreHook>(() => ({ is: 'store', value, read, next: null }));
    if (!same(hook.value, value)) {
      hook.value = value;
      changed = true;
    }
    hook.next = read;
    effect('passive', () => {
      const check = () => checkStore(owner, hook);
      check();
      return subscribe(check);
    }, [subscribe]);
    return value;
  },
  useOptimistic: (value: unknown, reducer?: AnyFunction) => {
    const owner = running();
    const hook = hookOf<MemoHook>(() => ({ is: 'memo', value: [], deps: undefined }));
    const waiting = hook.value as unknown[][];
    const add = memo(
      () => (action: unknown) => {
        const entry = [action];
        waiting.push(entry);
        schedule(owner);
        const done = () => {
          waiting.splice(waiting.indexOf(entry), 1);
          schedule(owner);
        };
        // Outside of an action it lasts for one render.
        if (shared.T === null) later(done);
        else atEnd(done);
      },
      [],
    );
    changed = true;
    const next = reducer ?? basic;
    return [waiting.reduce<unknown>((now, [action]) => next(now, action), value), add];
  },
  useActionState: (action: AnyFunction, first: unknown) => {
    const [state, set] = hooks.useState({ value: first, failed: false }) as [
      { value: unknown; failed: boolean },
      AnyFunction,
    ];
    const [pending, setPending] = hooks.useState(false) as [boolean, AnyFunction];
    const latest = hooks.useRef(action) as RefHook;
    effect('insertion', () => {
      latest.current = action;
    });
    const run = memo(() => {
      let value = first;
      let busy = false;
      let waiting: unknown[] = [];
      const finish = (last: unknown, failed: boolean) => {
        waiting = [];
        busy = false;
        atEnd(() => {
          set({ value: last, failed });
          setPending(false);
        });
      };
      const take = (next: unknown) => {
        value = next;
        if (waiting.length > 0) start(waiting.shift());
        else finish(value, false);
      };
      const fail = (error: unknown) => finish(error, true);
      const start = (payload: unknown) => {
        try {
          const result = transit(() => {
            const given = (latest.current as AnyFunction)(value, payload);
            // Before anything else hears of its end.
            if (isThenable(given)) given.then(take, fail);
            return given;
          });
          if (!isThenable(result)) take(result);
        } catch (error) {
          fail(error);
        }
      };
      return (payload: unknown) => {
        if (busy) {
          waiting.push(payload);
          return;
        }
        busy = true;
        start(payload);
        if (busy) urgently(() => setPending(true));
      };
    }, []);
    if (state.failed) throw state.value;
    return [state.value, run, pending];
  },
  useFormState: (action: AnyFunction, first: unknown) => hooks.useActionState(action, first),
  useHostTransitionStatus: () => NO_ACTION,
  useCacheRefresh: () => () => {},
  useEffectEvent: (run: AnyFunction) => {
    const hook = hookOf<EventHook>(() => {
      const made: EventHook = {
        is: 'event',
        run,
        next: null,
        call: (...args) => made.run(...args),
      };
      return made;
    });
    hook.next = run;
    return hook.call;
  },
  // The cache of React Compiler.
  useMemoCache: (size: number): unknown[] => {
    const owner = running();
    owner.memoCache ??= [];
    const at = cacheCursor++;
    let cache = owner.memoCache[at];
    if (cache === undefined) {
      cache = new Array(size).fill(EMPTY_CACHE);
      owner.memoCache[at] = cache;
    }
    return cache;
  },
};
let cacheCursor = 0;

function checkStore(owner: Unit, hook: StoreHook): void {
  if (owner.gone) return;
  try {
    if (same(hook.read(), hook.value)) return;
  } catch {
    // It throws again where a boundary can take it.
  }
  schedule(owner);
}

const caches = new Map<AnyFunction, unknown>();
const isEffect = (hook: Hook): hook is EffectHook =>
  hook.is === 'passive' || hook.is === 'layout' || hook.is === 'insertion';

const cacheHost = {
  getCacheForType: (make: AnyFunction) => {
    if (!caches.has(make)) caches.set(make, make());
    return caches.get(make);
  },
  cacheSignal: () => null,
  getOwner: () => null,
};

// Runs a function component until it stops setting its own state.
function run(owner: Unit, component: AnyFunction, props: Props, second?: unknown): unknown {
  const before = { unit, cursor, again, cacheCursor, H: shared.H, A: shared.A };
  unit = owner;
  shared.H = hooks;
  shared.A = cacheHost;
  const known = owner.hooks?.length;
  try {
    let result: unknown;
    let turns = 0;
    do {
      if (++turns > 25) {
        throw new Error(
          'Too many re-renders. React limits the number of renders to prevent an infinite loop.',
        );
      }
      again = false;
      cursor = 0;
      cacheCursor = 0;
      result = component(props, second);
    } while (again);
    if (known !== undefined && known > cursor) {
      if (isDev && owner.refreshed) throw new Restart();
      throw new Error('Rendered fewer hooks than expected. Hooks must run in the same order.');
    }
    owner.refreshed = false;
    return result;
  } catch (error) {
    throw asWaiting(error);
  } finally {
    unit = before.unit;
    cursor = before.cursor;
    again = before.again;
    cacheCursor = before.cacheCursor;
    shared.H = before.H;
    shared.A = before.A;
  }
}

// ---- making and updating the tree

function resolveLazy(type: unknown): unknown {
  let now = type;
  while ((now as { $$typeof?: symbol } | null)?.$$typeof === LAZY) {
    const lazy = now as { _payload: unknown; _init: AnyFunction };
    try {
      now = lazy._init(lazy._payload);
    } catch (error) {
      if (isThenable(error)) throw new Waiting(error);
      throw error;
    }
  }
  return now;
}

const isClass = (type: unknown) =>
  (type as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent != null;

function tagOf(type: unknown): number {
  if (typeof type === 'string') return HOST;
  if (typeof type === 'function') return isClass(type) ? CLASS : FUNCTION;
  if (GROUPS.has(type)) return GROUP;
  if (type === SUSPENSE_TYPE) return SUSPENSE;
  if (type === ACTIVITY_TYPE) return ACTIVITY;
  const kind = (type as { $$typeof?: symbol } | null | undefined)?.$$typeof;
  if (kind === FORWARD_REF) return FORWARD;
  if (kind === CONTEXT) return PROVIDER;
  if (kind === CONSUMER_TYPE) return CONSUMER;
  throw new Error(
    `An element has an invalid type: ${type === undefined ? 'undefined' : String(type)}`,
  );
}

type Element = { $$typeof: symbol; type: unknown; key: string | null; props: Props };
const isElement = (value: unknown): value is Element =>
  typeof value === 'object' && value !== null && (value as Element).$$typeof === ELEMENT;

// What a type in an element runs, and how its props are compared when a memo is around it.
function resolve(elementType: unknown): Pick<Unit, 'type' | 'compare'> {
  let type = latest(resolveLazy(latest(elementType)));
  let compare: Unit['compare'] = null;
  while ((type as { $$typeof?: symbol } | null)?.$$typeof === MEMO) {
    const wrapped = type as { type: unknown; compare: Unit['compare'] };
    compare ??= wrapped.compare ?? shallowEqual;
    type = latest(resolveLazy(wrapped.type));
  }
  return { type, compare };
}

// Gives the place of a unit to a new one.
function restart(target: Unit): void {
  const parent = target.return as Unit;
  target.elementType = null;
  parent.stale = true;
  schedule(parent);
}

// The unit for a child that is new in its place. Its children come with draw.
function create(parent: Unit, child: unknown, index: number): Unit {
  const { root } = parent;
  const depth = parent.depth + 1;
  let made: Unit;
  if (typeof child === 'string') {
    made = new Unit(TEXT, parent, root, depth);
    made.node = root.host.createText(child);
    made.element = child;
  } else if (isElement(child)) {
    const elementType = child.type;
    const { type, compare } = resolve(elementType);
    made = new Unit(tagOf(type), parent, root, depth);
    made.type = type;
    made.elementType = elementType;
    made.compare = compare;
    made.key = child.key;
  } else {
    // A list inside a list.
    made = new Unit(GROUP, parent, root, depth);
    made.type = FRAGMENT;
    made.elementType = FRAGMENT;
  }
  made.index = index;
  made.scope = parent.provides ?? parent.scope;
  return made;
}

const refOf = (props: Props) => props.ref ?? null;

// Draws a unit from an element, new or known. Nothing happens for the element it has.
function draw(target: Unit, child: unknown, isNew: boolean): void {
  if (!isNew && child === target.element && !target.stale) return;
  if (target.tag === TEXT) {
    if (!isNew) target.root.host.updateText(target.node, child as string);
    target.element = child;
    return;
  }
  const props = isElement(child) ? child.props : ({ children: child } as Props);
  const before = target.props;
  target.element = child;
  target.props = props;
  if (
    !isNew &&
    target.compare !== null &&
    refOf(before) === refOf(props) &&
    target.compare(before, props)
  ) {
    // Nothing above it changed, so it keeps what it had, also when its state or a context draws it again.
    target.props = before;
    if (target.stale || target.dirty) redraw(target, false, before, true);
    return;
  }
  redraw(target, isNew, before, false);
}

// Runs a unit with its props. bySelf: nothing above it changed, only what it holds or reads.
function redraw(target: Unit, isNew: boolean, before: Props, bySelf: boolean): void {
  const { tag, props, root } = target;
  const wasStale = target.stale;
  target.dirty = false;
  target.stale = false;
  switch (tag) {
    case FUNCTION:
    case FORWARD: {
      changed = !bySelf || wasStale;
      const { type } = target;
      let content: unknown;
      try {
        if (tag === FUNCTION) content = run(target, type as AnyFunction, props);
        else {
          const { ref, ...rest } = props;
          const given = 'ref' in props ? rest : props;
          content = run(target, (type as { render: AnyFunction }).render, given, ref ?? null);
        }
      } catch (error) {
        if (isDev && error instanceof Restart) {
          restart(target);
          return;
        }
        target.stale = true;
        throw error;
      }
      // Its state came out as it was, so its effects have no reason to run either.
      if (!changed) {
        for (const hook of target.hooks ?? []) if (isEffect(hook) && hook.on) hook.next = null;
        return;
      }
      reconcile(target, content, isNew);
      if (target.hooks !== null) touch(target);
      return;
    }
    case CLASS:
      drawClass(target, isNew, wasStale);
      return;
    case HOST: {
      if (isNew) target.node = root.host.createNode(target.type as string, props, target);
      else if (before !== props) root.host.updateNode(target.node, props);
      reconcile(target, props.children, isNew);
      if (isNew && target.children.length > 0) root.host.setChildren(target.node, hostsOf(target));
      takeRef(target);
      return;
    }
    case PROVIDER: {
      const context = target.type as AnyContext;
      if (target.provides === null) {
        target.provides = {
          context,
          value: props.value,
          readers: new Set(),
          up: target.scope,
        };
      } else if (!same(target.provides.value, props.value)) provide(target.provides, props.value);
      reconcile(target, props.children, isNew);
      return;
    }
    case CONSUMER: {
      const { _context: context } = target.type as { _context: AnyContext };
      let content: unknown;
      try {
        content = run(target, () => (props.children as AnyFunction)(readContext(context)), props);
      } catch (error) {
        target.stale = true;
        throw error;
      }
      reconcile(target, content, isNew);
      return;
    }
    case SUSPENSE:
      drawSuspense(target, isNew);
      return;
    case ACTIVITY:
      drawActivity(target, isNew);
      return;
    default:
      reconcile(target, props.children, isNew);
  }
}

// Gives the readers of a context its new value. They are drawn in this pass, whatever is between.
export function provide(scope: Scope, value: unknown): void {
  scope.value = value;
  for (const reader of scope.readers) {
    if (reader.gone) continue;
    reader.stale = true;
    schedule(reader);
  }
}

function takeRef(target: Unit): void {
  const ref = refOf(target.props);
  if (ref === target.ref) return;
  if (!target.refChanged) target.oldRef = target.ref;
  target.refChanged = true;
  target.ref = ref;
  touch(target);
}

function touch(target: Unit): void {
  if (target.touched) return;
  target.touched = true;
  target.root.touched.push(target);
}

// The view the unit's own views are in has other ones now.
function reshape(from: Unit): void {
  let at: Unit | null = from;
  while (at !== null && at.tag !== HOST && at.tag !== ROOT) at = at.return;
  if (at !== null) at.root.reshaped.add(at);
}

function hostsOf(parent: Unit): unknown[] {
  const found: unknown[] = [];
  const walk = (units: Unit[]) => {
    for (const each of units) {
      if (each.tag === HOST || each.tag === TEXT) found.push(each.node);
      else walk(each.children);
    }
  };
  walk(parent.children);
  return found;
}

const isEmpty = (child: unknown) =>
  child === null || child === undefined || typeof child === 'boolean' || child === '';

// The children of an element as a list of what can be drawn, where null keeps an empty place.
function listOf(given: unknown): readonly unknown[] {
  if (Array.isArray(given)) return given;
  if (typeof given === 'object' && given !== null && !isElement(given)) {
    const iterator = (given as { [Symbol.iterator]?: () => Iterator<unknown> })[Symbol.iterator];
    if (typeof iterator === 'function') return Array.from(given as Iterable<unknown>);
  }
  return [given];
}

function childOf(parent: Unit, given: unknown): unknown {
  if (isEmpty(given)) return null;
  switch (typeof given) {
    case 'string':
      return given;
    case 'number':
    case 'bigint':
      return String(given);
    case 'object': {
      if (isElement(given)) return given;
      const kind = (given as { $$typeof?: symbol }).$$typeof;
      if (kind === LAZY) return childOf(parent, resolveLazy(given));
      if (kind === CONTEXT)
        return childOf(
          parent,
          asUnit(parent, () => readUsable(given)),
        );
      if (kind === PORTAL) throw new Error('A portal cannot be drawn in a row.');
      if (isThenable(given)) return childOf(parent, track(given));
      if (Array.isArray(given) || Symbol.iterator in (given as object)) return listOf(given);
      throw new Error(
        `Objects are not valid as a React child (found: object with keys {${Object.keys(given as object).join(', ')}}). If you meant to render a collection of children, use an array instead.`,
      );
    }
    default:
      // A function or a symbol, which React leaves out.
      return null;
  }
}

const matches = (known: Unit, child: unknown): boolean => {
  if (typeof child === 'string') return known.tag === TEXT;
  if (isElement(child)) {
    const { tag, elementType } = known;
    if (tag === TEXT || elementType === child.type) return tag !== TEXT;
    return isDev && elementType !== null && latest(elementType) === latest(child.type);
  }
  return known.tag === GROUP && known.elementType === FRAGMENT;
};
const keyOf = (child: unknown) => (isElement(child) ? child.key : null);

// Under a fallback, everything is drawn once more past what waits, so that all of it starts to load at the same time.
let warms = false;

function reconcile(parent: Unit, given: unknown, isNew: boolean): void {
  let content = given;
  // A fragment without a key at the top of a component is only its children.
  while (isElement(content) && content.type === FRAGMENT && content.key === null)
    content = content.props.children;
  const old = parent.children;
  if (old.length === 0 && isEmpty(content)) return;
  const list = listOf(content);
  const next: Unit[] = [];
  let at = 0;
  let left: Map<string | number, Unit> | null = null;
  let moved = false;
  let last = -1;
  let waiting: Waiting | null = null;
  const rest = () => {
    const units = new Map<string | number, Unit>();
    for (; at < old.length; at++) {
      const each = old[at] as Unit;
      units.set(each.key ?? each.index, each);
    }
    return units;
  };
  try {
    for (let index = 0; index < list.length; index++) {
      const child = childOf(parent, list[index]);
      const key = keyOf(child);
      let known: Unit | undefined;
      if (left === null && at < old.length) {
        const here = old[at] as Unit;
        if (child !== null && here.index === index && here.key === key) {
          known = here;
          at++;
        } else if (here.index <= index || key !== null) left = rest();
      }
      if (child === null) continue;
      if (known === undefined && left !== null) {
        known = left.get(key ?? index);
        if (known !== undefined) left.delete(key ?? index);
      }
      const fits = known !== undefined && matches(known, child);
      const target = fits ? (known as Unit) : create(parent, child, index);
      if (fits) {
        target.kept = true;
        if (target.slot < last) moved = true;
        else last = target.slot;
      } else moved = true;
      target.index = index;
      next.push(target);
      if (!warms) draw(target, child, !fits);
      else {
        try {
          draw(target, child, !fits);
        } catch (error) {
          if (!(error instanceof Waiting)) throw error;
          waiting ??= error;
        }
      }
    }
    if (waiting !== null) throw waiting;
  } catch (error) {
    // All of them stay in reach, for the boundary that takes them away or draws them again.
    parent.children = old.concat(next.filter((each) => !each.kept));
    for (const each of old) each.kept = false;
    parent.stale = true;
    throw error;
  }
  parent.children = next;
  for (let slot = 0; slot < next.length; slot++) (next[slot] as Unit).slot = slot;
  for (const each of old) {
    if (each.kept) each.kept = false;
    else {
      remove(each);
      moved = true;
    }
  }
  // What a new one holds is taken with it.
  if (moved && !isNew) reshape(parent);
}

// ---- classes

const updater = {
  isMounted: (instance: Instance) => instance._reactInternals.part?.mounted === true,
  enqueueSetState: (instance: Instance, payload: unknown, done?: AnyFunction | null) =>
    enqueue(instance, { payload, done, replaces: false, forces: false, late: false }),
  enqueueReplaceState: (instance: Instance, payload: unknown, done?: AnyFunction | null) =>
    enqueue(instance, { payload, done, replaces: true, forces: false, late: false }),
  enqueueForceUpdate: (instance: Instance, done?: AnyFunction | null) =>
    enqueue(instance, { payload: null, done, replaces: false, forces: true, late: false }),
};

function enqueue(instance: Instance, update: ClassUpdate): void {
  const target = instance._reactInternals;
  if (target.gone) return;
  update.late = shared.T !== null;
  target.part?.queue.push(update);
  schedule(target);
}

type ClassType = {
  new (props: Props, context: unknown): Instance;
  contextType?: AnyContext;
  defaultProps?: Props;
  getDerivedStateFromProps?: (props: Props, state: unknown) => object | null;
  getDerivedStateFromError?: (error: unknown) => object | null;
  prototype: { isPureReactComponent?: boolean };
};

const takesErrors = (target: Unit) =>
  target.tag === CLASS &&
  ((target.type as ClassType).getDerivedStateFromError !== undefined ||
    target.part?.instance.componentDidCatch !== undefined);

function classProps(target: Unit, props: Props): Props {
  const { defaultProps } = target.type as ClassType;
  if (defaultProps === undefined && !('ref' in props)) return props;
  const { ref: _ref, ...own } = props;
  for (const key in defaultProps) if (own[key] === undefined) own[key] = defaultProps[key];
  return own;
}

function drawClass(target: Unit, isNew: boolean, wasStale: boolean, failed?: boolean): void {
  const type = target.type as ClassType;
  const known = target.part?.given === target.props ? target.part.instance.props : undefined;
  const props = known ?? classProps(target, target.props);
  const context =
    type.contextType == null
      ? NO_PROPS
      : asUnit(target, () => readContext(type.contextType as AnyContext));
  let { part } = target;
  let updates = true;
  let content: unknown;
  try {
    if (part === null) {
      const instance = new type(props, context);
      instance.props = props;
      instance.context = context;
      instance.refs ??= {};
      instance.updater = updater;
      instance._reactInternals = target;
      if (instance.state === undefined) instance.state = null;
      part = {
        instance,
        given: target.props,
        queue: [],
        done: [],
        before: null,
        mounted: false,
        caught: [],
      };
      target.part = part;
      derive(type, instance, props);
      if (type.getDerivedStateFromProps === undefined && !instance.getSnapshotBeforeUpdate) {
        instance.componentWillMount?.();
        instance.UNSAFE_componentWillMount?.();
      }
      takeUpdates(part, props);
      target.dirty = false;
    } else {
      const { instance } = part;
      const old = { props: instance.props, state: instance.state };
      const legacy =
        type.getDerivedStateFromProps === undefined && !instance.getSnapshotBeforeUpdate;
      if (legacy && (old.props !== props || instance.context !== context)) {
        instance.componentWillReceiveProps?.(props, context);
        instance.UNSAFE_componentWillReceiveProps?.(props, context);
      }
      const forced = takeUpdates(part, props);
      // What it set itself just now is in it.
      target.dirty = false;
      const next = instance.state;
      if (failed !== true) derive(type, instance, props);
      const state = instance.state;
      // shouldComponentUpdate still sees the old state.
      instance.state = old.state;
      const idle = old.props === props && old.state === state && instance.context === context;
      if (failed === true || forced || wasStale) updates = true;
      else if (idle) updates = false;
      else if (instance.shouldComponentUpdate !== undefined) {
        updates = instance.shouldComponentUpdate(props, state, context) !== false;
      } else if (type.prototype.isPureReactComponent === true) {
        updates =
          !shallowEqual(old.props, props) || !shallowEqual(old.state as Props, state as Props);
      }
      if (updates && legacy) {
        instance.componentWillUpdate?.(props, state, context);
        instance.UNSAFE_componentWillUpdate?.(props, state, context);
      }
      instance.props = props;
      part.given = target.props;
      instance.state = state ?? next;
      instance.context = context;
      if (updates && part.mounted) part.before ??= old;
    }
    if (updates) {
      const { instance } = part;
      const nothing = failed === true && type.getDerivedStateFromError === undefined;
      content = nothing ? null : asUnit(target, () => instance.render());
    }
  } catch (error) {
    target.stale = true;
    throw error;
  }
  if (updates) {
    try {
      reconcile(target, content, isNew);
    } catch (error) {
      // What is below it, and not what it does itself, is its own to take.
      if (failed === true || error instanceof Waiting || !takesErrors(target)) throw error;
      capture(target, error, isNew);
    }
  }
  takeRef(target);
  if (updates || part.done.length > 0) touch(target);
}

// Draws a class again after something below it threw, without what was there.
function capture(target: Unit, error: unknown, isNew = false): void {
  const { children } = target;
  target.children = NONE;
  for (const each of children) remove(each);
  if (!isNew) reshape(target);
  const part = target.part as ClassPart;
  const { getDerivedStateFromError } = target.type as ClassType;
  part.caught.push(error);
  if (getDerivedStateFromError !== undefined) {
    const more = getDerivedStateFromError(error);
    if (more != null) part.instance.state = { ...(part.instance.state as object), ...more };
  }
  target.stale = false;
  drawClass(target, isNew, true, true);
  touch(target);
}

// Reads context for a class, which hooks may not be called in.
function asUnit<T>(target: Unit, read: () => T): T {
  const before = { unit, H: shared.H, A: shared.A };
  unit = target;
  shared.H = classHooks;
  shared.A = cacheHost;
  try {
    return read();
  } catch (error) {
    throw asWaiting(error);
  } finally {
    unit = before.unit;
    shared.H = before.H;
    shared.A = before.A;
  }
}
const noHooks = () => {
  throw new Error('Invalid hook call. Hooks can only be called inside of a function component.');
};
const classHooks = {
  ...Object.fromEntries(Object.keys(hooks).map((name) => [name, noHooks])),
  readContext,
  use: readUsable,
};

function derive(type: ClassType, instance: Instance, props: Props): void {
  const more = type.getDerivedStateFromProps?.(props, instance.state);
  if (more != null) instance.state = { ...(instance.state as object), ...more };
}

// True when one of them forces an update.
function takeUpdates(part: ClassPart, props: Props): boolean {
  const { instance, queue } = part;
  if (queue.length === 0) return false;
  part.queue = [];
  let forced = false;
  for (const update of queue) {
    const { payload, done, replaces, forces, late } = update;
    if (late && open > 0) {
      if (part.queue.length === 0) atEnd(() => schedule(instance._reactInternals));
      part.queue.push(update);
      continue;
    }
    if (forces) forced = true;
    else {
      const more =
        typeof payload === 'function' ? payload.call(instance, instance.state, props) : payload;
      if (more != null) {
        instance.state = replaces ? more : { ...(instance.state as object), ...(more as object) };
      }
    }
    if (done != null) part.done.push(done);
  }
  return forced;
}

// ---- what hides and shows

const groupIn = (parent: Unit, slot: number): Unit => {
  const made = new Unit(GROUP, parent, parent.root, parent.depth + 1);
  made.type = FRAGMENT;
  made.elementType = FRAGMENT;
  made.index = slot;
  made.slot = slot;
  made.scope = parent.scope;
  return made;
};

function drawSuspense(target: Unit, isNew: boolean): void {
  const { children } = target.props;
  const content = target.children[0] ?? groupIn(target, 0);
  if (target.children.length === 0) target.children = [content];
  try {
    content.props = { children };
    reconcile(content, children, isNew);
  } catch (error) {
    if (!(error instanceof Waiting)) throw error;
    cover(target, error.promise, isNew);
    return;
  }
  content.stale = false;
  target.shown = true;
  if (!target.covered) return;
  uncover(target);
  // The fallback has served.
  const [, spare] = target.children;
  target.children = [content];
  if (spare !== undefined) remove(spare);
  hide(content, false);
  if (!isNew) reshape(target);
}

// Shows the fallback of a Suspense until the promise is settled. Content that was on screen stays under it, with its state.
function cover(target: Unit, promise: Thenable, isNew: boolean): void {
  const { root } = target;
  const [content] = target.children as [Unit];
  if (!target.shown) {
    for (const each of content.children) remove(each);
    content.children = NONE;
  }
  content.stale = true;
  if (!target.covered) {
    target.covered = true;
    root.covers++;
    if (target.shown) root.conceals.push({ from: content, all: false });
  }
  hide(content, true);
  const spare = target.children[1] ?? groupIn(target, 1);
  const first = target.children.length === 1;
  target.children = [content, spare];
  retryAfter(target, promise);
  if (!warms) root.warm(target);
  const warmed = warms;
  warms = false;
  try {
    reconcile(spare, target.props.fallback, first);
  } finally {
    warms = warmed;
  }
  if (!isNew) reshape(target);
}

// Draws what waits once more when the promise is settled.
function retryAfter(target: Unit, promise: Thenable): void {
  target.waits ??= new WeakSet();
  if (target.waits.has(promise)) return;
  target.waits.add(promise);
  const retry = () => {
    target.waits?.delete(promise);
    if (target.gone || !target.covered) return;
    target.stale = true;
    if (target.tag === ACTIVITY) target.root.putOff(target);
    else schedule(target);
  };
  promise.then(retry, retry);
}

function uncover(target: Unit): void {
  target.covered = false;
  target.root.covers--;
  target.root.reveals.push(target.tag === SUSPENSE ? (target.children[0] as Unit) : target);
}

function drawActivity(target: Unit, isNew: boolean): void {
  const { root, props } = target;
  const hidden = props.mode === 'hidden';
  if (hidden && !target.covered) {
    target.covered = true;
    root.covers++;
    if (!isNew) root.conceals.push({ from: target, all: true });
  } else if (!hidden && target.covered) uncover(target);
  hide(target, hidden);
  // What nobody sees is drawn after everything else.
  if (hidden && !root.drawsHidden) {
    root.putOff(target);
    return;
  }
  try {
    reconcile(target, props.children, isNew);
  } catch (error) {
    // A hidden part waits by itself, and nothing that shows makes place for a fallback.
    if (!hidden || !(error instanceof Waiting)) throw error;
    retryAfter(target, error.promise);
  }
  if (hidden) hide(target, true);
}

function hide(from: Unit, hidden: boolean): void {
  if (!hidden && from.root.covers === 0 && !from.root.hides) return;
  from.root.hides = true;
  for (const node of hostsOf(from)) from.root.host.setHidden(node, hidden);
}

// Whether something around a unit is hidden, so that its effects wait.
function isConcealed(target: Unit): boolean {
  if (target.root.covers === 0) return false;
  let from = target;
  for (let at = target.return; at !== null; from = at, at = at.return) {
    if (at.covered && (at.tag === ACTIVITY || at.children[0] === from)) return true;
  }
  return false;
}

// Whether a unit is in what a Suspense shows its fallback for, or in a hidden Activity that could not be drawn to its end.
function isWaiting(target: Unit): boolean {
  if (target.root.covers === 0) return false;
  let from = target;
  for (let at = target.return; at !== null; from = at, at = at.return)
    if (at.covered && (at.tag === ACTIVITY ? at.stale : at.children[0] === from)) return true;
  return false;
}

// Whether a hidden Activity is around a unit.
function inHidden(target: Unit): boolean {
  if (target.root.covers === 0) return false;
  for (let at = target.return; at !== null; at = at.return)
    if (at.covered && at.tag === ACTIVITY) return true;
  return false;
}

// ---- taking away

function remove(target: Unit): void {
  leave(target);
  target.root.removed.push(target);
}

function leave(target: Unit): void {
  target.gone = true;
  target.dirty = false;
  if (target.covered) {
    target.covered = false;
    target.root.covers--;
  }
  if (target.reads !== null) for (const scope of target.reads) scope.readers.delete(target);
  for (const each of target.children) leave(each);
}

// Ends what a unit and the ones below it set up, from the top down as React does. Hidden ones ended theirs before.
function disconnect(target: Unit, gone: boolean): void {
  const { hooks: own, part } = target;
  if (own !== null) {
    for (const hook of own)
      if (isEffect(hook) && hook.on && (hook.is === 'layout' || (gone && hook.is === 'insertion')))
        stop(target, hook);
  }
  if (part?.mounted) {
    part.mounted = false;
    safely(target, () => part.instance.componentWillUnmount?.());
  }
  detach(target, target.ref);
  for (const each of target.children) {
    if (!gone && each.covered && each.tag === ACTIVITY) continue;
    disconnect(each, gone);
  }
}

// The passive effects of the same units, which end after the commit.
function disconnectPassive(target: Unit): void {
  for (const hook of target.hooks ?? [])
    if (isEffect(hook) && hook.is === 'passive' && hook.on) stop(target, hook);
  for (const each of target.children) disconnectPassive(each);
}

function stop(target: Unit, hook: EffectHook): void {
  const { destroy } = hook;
  hook.on = false;
  hook.destroy = null;
  if (destroy !== null) safely(target, destroy);
}

function start(target: Unit, hook: EffectHook): void {
  if (hook.next !== null) {
    hook.create = hook.next.create;
    hook.deps = hook.next.deps;
    hook.next = null;
  }
  hook.on = true;
  safely(target, () => {
    const destroy = hook.create();
    hook.destroy = typeof destroy === 'function' ? (destroy as AnyFunction) : null;
  });
}

function detach(target: Unit, ref: unknown): void {
  if (!target.refOn) return;
  target.refOn = false;
  const cleanup = target.refCleanup;
  target.refCleanup = null;
  safely(target, () => {
    if (typeof cleanup === 'function') cleanup();
    else if (typeof ref === 'function') ref(null);
    else if (ref !== null) (ref as RefHook).current = null;
  });
}

function attach(target: Unit): void {
  const { ref, root } = target;
  if (ref === null || target.refOn) return;
  target.refOn = true;
  const view = target.tag === CLASS ? target.part?.instance : root.host.instanceOf(target.node);
  safely(target, () => {
    if (typeof ref === 'function') {
      const cleanup = (ref as AnyFunction)(view);
      target.refCleanup = typeof cleanup === 'function' ? cleanup : null;
    } else (ref as RefHook).current = view;
  });
}

// An error of an effect goes to a boundary once the commit is through.
function safely(target: Unit, call: () => unknown): void {
  try {
    call();
  } catch (error) {
    target.root.failed.push({ target, error });
  }
}

// ---- the root

const schedule = (target: Unit): void => {
  if (target.gone) return;
  if (target.root.nested > 50) {
    target.root.nested = 0;
    throw new Error(
      'Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops.',
    );
  }
  if (inHidden(target)) {
    target.root.putOff(target);
    return;
  }
  if (!target.dirty) {
    target.dirty = true;
    target.root.queue.push(target);
  }
  target.root.request();
};

const later = (call: () => void) => {
  const queue = shared.actQueue;
  if (queue != null) {
    queue.push(() => {
      call();
      return null;
    });
  } else queueMicrotask(call);
};
// After what this commit changed had its chance to show.
const muchLater = (call: () => void) => {
  if (shared.actQueue != null) later(call);
  else setTimeout(call, 0);
};

// Something a commit does at a unit: on the way down to its children, or on the way back up from them.
type Step = { at: Unit; down: boolean; run: () => void };

// The order in which React's walk through the tree gets to two steps.
function order(a: Step, b: Step): number {
  let one = a.at;
  let two = b.at;
  while (one.depth > two.depth) one = one.return as Unit;
  while (two.depth > one.depth) two = two.return as Unit;
  if (one === two) {
    if (a.at === b.at) return Number(b.down) - Number(a.down);
    if (a.at === one) return a.down ? -1 : 1;
    return b.down ? 1 : -1;
  }
  while (one.return !== two.return) {
    one = one.return as Unit;
    two = two.return as Unit;
  }
  return one.slot - two.slot;
}

const walk = (steps: Step[]) => {
  if (steps.length > 1) steps.sort(order);
  for (const { run } of steps) run();
};

let roots = 0;

export class Root {
  readonly id = ++roots;
  ids = 0;
  readonly top: Unit;
  // The contexts given to the root, which every row reads.
  readonly scopes = new Map<AnyContext, Scope>();
  queue: Unit[] = [];
  touched: Unit[] = [];
  removed: Unit[] = [];
  readonly reshaped = new Set<Unit>();
  conceals: { from: Unit; all: boolean }[] = [];
  reveals: Unit[] = [];
  failed: { target: Unit; error: unknown }[] = [];
  private passive: Unit[] = [];
  // The passive effects that end with what was taken away or hidden.
  private passiveEnds: Step[] = [];
  covers = 0;
  hides = false;
  private busy = false;
  private asked = false;
  // How often what was drawn asked for more before anything else could run.
  nested = 0;
  // More than one place of the tree changed, so the units were not touched in their order.
  private mixed = false;

  constructor(readonly host: AnyHost) {
    followTransitions();
    this.top = new Unit(ROOT, null, this, 0);
  }

  // Draws the element now, with every update its effects ask for at once.
  render(element: ReactNode): void {
    if (isDev) refreshes(this, element !== null);
    this.top.props = { children: element };
    this.top.stale = true;
    if (!this.top.dirty) {
      this.top.dirty = true;
      this.queue.push(this.top);
    }
    this.flush();
  }

  // Gives a context to everything in the root.
  give(context: unknown, value: unknown): void {
    const known = this.scopes.get(context as AnyContext);
    if (known === undefined) {
      const scope = { context: context as AnyContext, value, readers: new Set<Unit>(), up: null };
      this.scopes.set(context as AnyContext, scope);
    } else if (!same(known.value, value)) provide(known, value);
  }

  // Runs what a commit left for after it.
  settle(): void {
    if (this.busy) return;
    this.busy = true;
    try {
      this.flushPassive();
    } finally {
      this.busy = false;
    }
    if (this.queue.length > 0 || this.failed.length > 0) this.flush();
    if (this.cold.size > 0) {
      const units = [...this.cold];
      this.cold.clear();
      warms = true;
      try {
        this.drawAgain(units.filter((each) => each.covered));
      } finally {
        warms = false;
      }
    }
    if (this.hidden.size === 0) return;
    const units = [...this.hidden];
    this.hidden.clear();
    this.drawsHidden = true;
    try {
      this.drawAgain(units);
    } finally {
      this.drawsHidden = false;
    }
  }

  // Runs the components of a saved file with the state they have, or anew when their hooks are not the same.
  refresh(): void {
    const look = (from: Unit): void => {
      for (const each of from.children) {
        look(each);
        if (each.tag !== FUNCTION && each.tag !== FORWARD && each.tag !== CLASS) continue;
        const { type, compare } = resolve(each.elementType);
        if (type === each.type && compare === each.compare) continue;
        if (each.tag === CLASS || tagOf(type) !== each.tag) {
          restart(each);
          continue;
        }
        each.type = type;
        each.compare = compare;
        each.refreshed = true;
        each.stale = true;
        each.memoCache = null;
        for (const hook of each.hooks ?? [])
          if (isEffect(hook) || hook.is === 'memo') hook.deps = undefined;
        schedule(each);
      }
    };
    look(this.top);
    this.flush();
  }

  private drawAgain(units: Unit[]): void {
    for (const each of units) {
      if (each.gone || each.dirty) continue;
      each.stale ||= each.tag === ACTIVITY || each.tag === SUSPENSE;
      each.dirty = true;
      this.queue.push(each);
    }
    this.flush();
  }

  // Suspenses whose content stopped at the first part that waits.
  private readonly cold = new Set<Unit>();
  warm(target: Unit): void {
    this.cold.add(target);
    this.askPassive();
  }

  // What is inside a hidden Activity waits until all the rest is drawn.
  drawsHidden = false;
  private readonly hidden = new Set<Unit>();
  putOff(target: Unit): void {
    this.hidden.add(target);
    this.askPassive();
  }

  request(): void {
    if (this.busy || this.asked) return;
    this.asked = true;
    later(() => {
      this.asked = false;
      this.flush();
    });
  }

  private flush(): void {
    if (this.busy) return;
    this.busy = true;
    try {
      let turns = 0;
      while (this.queue.length > 0 || this.failed.length > 0) {
        this.nested = ++turns;
        this.flushPassive();
        this.takeFailed();
        this.draw();
        this.commit();
      }
    } finally {
      this.busy = false;
      this.nested = 0;
    }
  }

  private draw(): void {
    let places = 0;
    while (this.queue.length > 0) {
      const units = this.queue;
      this.queue = [];
      if (units.length > 1) units.sort((a, b) => a.depth - b.depth);
      for (const each of units) {
        if (!each.dirty || each.gone) continue;
        if (++places > 1) this.mixed = true;
        try {
          redraw(each, false, each.props, true);
        } catch (error) {
          this.recover(each, error);
        }
      }
    }
  }

  // Finds who takes what a unit threw, from the unit up.
  private recover(from: Unit, thrown: unknown): void {
    let error = thrown;
    let below = from;
    for (let at = from.return; at !== null; below = at, at = at.return) {
      try {
        if (error instanceof Waiting) {
          below.stale = true;
          if (at.tag === ACTIVITY && at.covered) {
            at.stale = true;
            retryAfter(at, error.promise);
            return;
          }
          if (at.tag !== SUSPENSE || at.children[0] !== below) continue;
          cover(at, error.promise, false);
          return;
        }
        if (at.gone || !takesErrors(at)) continue;
        this.mixed = true;
        capture(at, error);
        return;
      } catch (next) {
        error = next;
      }
    }
    const { top } = this;
    const { children } = top;
    top.children = NONE;
    for (const each of children) remove(each);
    this.reshaped.add(top);
    this.commit();
    this.host.report(
      error instanceof Waiting
        ? new Error('A component suspended without a Suspense above it.')
        : error,
    );
  }

  private takeFailed(): void {
    for (const { target, error } of this.failed.splice(0)) this.recover(target, error);
  }

  private commit(): void {
    const { host, removed, conceals, reveals } = this;
    if (reveals.length > 0) {
      this.reveals = [];
      for (const each of reveals) if (!each.gone) this.touchAll(each);
      this.mixed = true;
    }
    // What waits for data is told nothing until it shows, when all of it is touched again.
    const touched = this.touched.filter((each) => {
      const counts = !each.gone && !isWaiting(each);
      if (!counts) each.touched = false;
      return counts;
    });
    this.touched = [];
    if (this.mixed && touched.length > 1) {
      const steps = touched.map((at) => ({ at, down: false, run: () => {} }));
      steps.sort(order).forEach(({ at }, place) => {
        touched[place] = at;
      });
    }
    this.mixed = false;
    for (const each of touched) this.prepare(each);
    if (removed.length === 0 && conceals.length === 0)
      for (const each of touched) this.endOld(each);
    else {
      // What waits keeps what it no longer has until it shows without it.
      this.removed = removed.filter((each) => isWaiting(each));
      this.conceals = conceals.filter(({ from, all }) => all && !from.gone && isWaiting(from));
      const steps: Step[] = touched.map((at) => ({ at, down: false, run: () => this.endOld(at) }));
      for (const each of removed) {
        if (this.removed.includes(each)) continue;
        let at = each.return as Unit;
        while (at.gone) at = at.return as Unit;
        steps.push({ at, down: true, run: () => disconnect(each, true) });
        this.passiveEnds.push({ at, down: true, run: () => disconnectPassive(each) });
      }
      for (const each of conceals) {
        const { from, all } = each;
        // One that was hidden and shown again under a fallback has nothing to end.
        if (from.gone || this.conceals.includes(each) || (all && !from.covered)) continue;
        const inside = (end: (each: Unit) => void) => () => {
          for (const each of from.children) end(each);
        };
        steps.push({ at: from, down: false, run: inside((each) => disconnect(each, false)) });
        if (all) this.passiveEnds.push({ at: from, down: true, run: inside(disconnectPassive) });
      }
      walk(steps);
    }
    for (const each of this.reshaped) {
      if (each === this.top) host.setRootChildren(hostsOf(each));
      else if (!each.gone) host.setChildren(each.node, hostsOf(each));
    }
    // Views that came into something hidden since.
    if (this.covers > 0 && this.reshaped.size > 0) this.hideCovered(this.top);
    this.reshaped.clear();
    host.committed();
    for (const each of touched) this.layout(each);
    if (this.passive.length > 0 || this.passiveEnds.length > 0) this.askPassive();
  }

  private hideCovered(from: Unit): void {
    for (const each of from.children) {
      if (!each.covered) this.hideCovered(each);
      else if (each.tag === ACTIVITY) hide(each, true);
      else {
        hide(each.children[0] as Unit, true);
        if (each.children[1] !== undefined) this.hideCovered(each.children[1]);
      }
    }
  }

  private touchAll(from: Unit): void {
    for (const each of from.children) {
      if (each.covered && each.tag === ACTIVITY) continue;
      this.touchAll(each);
    }
    if (from.hooks !== null || from.part !== null || from.ref !== null) touch(from);
  }

  // Before anything of the last commit ends: snapshots, and the functions events and stores use from now on.
  private prepare(target: Unit): void {
    const { hooks: own, part } = target;
    if (target.gone) return;
    if (part?.before && part.instance.getSnapshotBeforeUpdate !== undefined) {
      const { before, instance } = part;
      safely(target, () => {
        before.snapshot = instance.getSnapshotBeforeUpdate?.(before.props, before.state);
      });
    }
    if (own === null) return;
    for (const hook of own) {
      if (hook.is === 'event' && hook.next !== null) hook.run = hook.next;
      if (hook.is === 'store' && hook.next !== null) hook.read = hook.next;
    }
  }

  private endOld(target: Unit): void {
    if (target.gone) return;
    if (target.refChanged) {
      target.refChanged = false;
      detach(target, target.oldRef);
      target.oldRef = null;
    }
    const { hooks: own } = target;
    if (own === null) return;
    for (const hook of own)
      if (hook.is === 'insertion' && hook.next !== null && hook.on) stop(target, hook);
    for (const hook of own) if (hook.is === 'insertion' && !hook.on) start(target, hook);
    for (const hook of own)
      if (hook.is === 'layout' && hook.next !== null && hook.on) stop(target, hook);
  }

  private layout(target: Unit): void {
    target.touched = false;
    if (target.gone || isConcealed(target)) return;
    const { hooks: own, part } = target;
    if (own !== null) {
      let waits = false;
      for (const hook of own) {
        if (hook.is === 'layout' && !hook.on) start(target, hook);
        if (hook.is === 'passive' && (hook.next !== null || !hook.on)) waits = true;
        // A store can have changed since it was read.
        if (hook.is === 'store') checkStore(target, hook);
      }
      if (waits) this.passive.push(target);
    }
    if (part !== null) this.tellClass(target, part);
    attach(target);
  }

  private tellClass(target: Unit, part: ClassPart): void {
    const { instance, before, caught, done } = part;
    part.before = null;
    if (!part.mounted) {
      part.mounted = true;
      if (instance.componentDidMount) safely(target, () => instance.componentDidMount?.());
    } else if (before !== null && instance.componentDidUpdate) {
      const { props, state, snapshot } = before;
      safely(target, () => instance.componentDidUpdate?.(props, state, snapshot));
    }
    if (done.length > 0) {
      part.done = [];
      for (const call of done) safely(target, () => call.call(instance));
    }
    if (caught.length > 0) {
      part.caught = [];
      for (const error of caught)
        safely(target, () => instance.componentDidCatch?.(error, { componentStack: '' }));
    }
  }

  private passiveAsked = false;
  private askPassive(): void {
    if (this.passiveAsked) return;
    this.passiveAsked = true;
    muchLater(() => this.settle());
  }

  private flushPassive(): void {
    this.passiveAsked = false;
    const { passive, passiveEnds } = this;
    if (passive.length === 0 && passiveEnds.length === 0) return;
    this.passive = [];
    this.passiveEnds = [];
    const waits = (target: Unit) => !target.gone && !isConcealed(target);
    const endOld = (target: Unit) => {
      if (!waits(target)) return;
      for (const hook of target.hooks ?? [])
        if (hook.is === 'passive' && hook.next !== null && hook.on) stop(target, hook);
    };
    if (passiveEnds.length === 0) for (const target of passive) endOld(target);
    else {
      walk(passiveEnds.concat(passive.map((at) => ({ at, down: false, run: () => endOld(at) }))));
    }
    for (const target of passive) {
      if (!waits(target)) continue;
      for (const hook of target.hooks ?? [])
        if (hook.is === 'passive' && !hook.on) start(target, hook);
    }
  }
}
