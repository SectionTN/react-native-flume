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
  // The actions it asked to be told about.
  asks: unknown;
  dispatch: AnyFunction;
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
type CacheHook = { is: 'cache'; slots: unknown[] };
type RefHook = { current: unknown; is?: undefined };
type Hook = StateHook | EffectHook | MemoHook | EventHook | StoreHook | CacheHook | RefHook;

// A context that a unit gives to all below it.
type Scope = { context: AnyContext; value: unknown; from: Unit; up: Scope | null };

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
  // As in a state hook.
  rest: ClassUpdate[] | null;
  base: unknown;
  asks: unknown;
  done: AnyFunction[];
  // Of the last commit, for componentDidUpdate.
  before: { props: Props; state: unknown; snapshot?: unknown } | null;
  mounted: boolean;
  caught: unknown[];
};

const NONE: Unit[] = [];
const NO_PROPS: Props = {};

// What is true of a unit.
const DIRTY = 1;
// Its last render did not finish, so the same element is no reason to skip it.
const STALE = 2;
const GONE = 4;
// Waits in the list of the commit.
const TOUCHED = 8;
// A Suspense that shows its fallback, or an Activity that is hidden.
const COVERED = 16;
// A Suspense whose content was on screen once.
const SHOWN = 32;
// Of the old children, one that is still there.
const KEPT = 64;
// Its component has just been replaced by Fast Refresh.
const REFRESHED = 128;
// Its children were given another order that no commit has seen.
const MOVED = 256;
// A Suspense that tries again after its promise.
const RETRIES = 512;

// Of a Suspense or an Activity.
type Waits = { promises: WeakSet<object>; tries: number };

type RefState = {
  now: unknown;
  // The one that has the view.
  given: unknown;
  changed: boolean;
  cleanup: unknown;
};

// One component, view or text in the tree. A list opens with thousands of them, so what only a few have shares a field.
export class Unit {
  // The component a consumer sees, which is the inner one of a memo around a function.
  type: unknown = null;
  key: string | null = null;
  index = 0;
  props: Props = NO_PROPS;
  children: Unit[] = NONE;
  // The view of a host, the part of a class, the scope of a provider, and what a Suspense or an Activity waits for.
  node: unknown = null;
  hooks: Hook[] | null = null;
  // The element it was drawn from. The same one again changes nothing.
  element: unknown = null;
  // The type in the element, and the comparison of a memo.
  elementType: unknown = null;
  compare: ((a: Props, b: Props) => boolean) | null = null;
  // The nearest context above it, and those it has read.
  scope: Scope | null = null;
  reads: Scope[] | null = null;
  refs: RefState | null = null;
  // Of a host with one text in it and nothing else, which has no unit of its own.
  words: unknown = null;
  flags = 0;
  return: Unit | null;

  constructor(
    readonly tag: number,
    parent: Unit | null,
    public root: Root,
  ) {
    this.return = parent;
  }

  // The names below are the ones of React's fibers, for code that walks from a component to its view.
  get alternate(): null {
    return null;
  }

  get memoizedProps(): Props {
    return this.props;
  }

  get child(): Unit | null {
    return this.children[0] ?? null;
  }

  get sibling(): Unit | null {
    const beside = this.return?.children;
    return beside?.[beside.indexOf(this) + 1] ?? null;
  }

  get stateNode(): unknown {
    return this.tag === CLASS ? partOf(this)?.instance : this.node;
  }

  get ref(): unknown {
    return this.refs?.now ?? null;
  }

  get refCleanup(): unknown {
    return this.refs?.cleanup ?? null;
  }

  set refCleanup(cleanup: unknown) {
    if (this.refs !== null) this.refs.cleanup = cleanup;
  }
}

const partOf = (target: Unit) => (target.tag === CLASS ? (target.node as ClassPart | null) : null);
const givenBy = (target: Unit) => (target.tag === PROVIDER ? (target.node as Scope | null) : null);

// ---- what is rendered now

let unit: Unit | null = null;
let cursor = 0;
let again = false;
// A state, a store or a context gave the running component something new.
let changed = false;

const same = Object.is;
const noop = () => {};

// Lists of two lengths are compared as far as the shorter one goes, as in React.
function equalDeps(
  a: readonly unknown[] | null | undefined,
  b: readonly unknown[] | null | undefined,
): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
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

function hookOf<H extends Hook>(make: (owner: Unit) => H): H {
  const owner = running();
  owner.hooks ??= [];
  const at = cursor++;
  const known = owner.hooks[at];
  if (known !== undefined) {
    if (isDev && (owner.flags & REFRESHED) !== 0 && known.is !== make(owner).is)
      throw new Restart();
    return known as H;
  }
  if (isDev && (owner.flags & REFRESHED) !== 0) throw new Restart();
  const hook = make(owner);
  owner.hooks.push(hook);
  return hook;
}

const basic: AnyFunction = (value, action) =>
  typeof action === 'function' ? (action as AnyFunction)(value) : action;

function dispatch(owner: Unit, hook: StateHook, action: unknown): void {
  if ((owner.flags & GONE) !== 0) return;
  if (owner === unit) {
    // Set while it renders: it runs once more before anything else.
    hook.queue ??= [];
    hook.queue.push({ action, eager: false, next: undefined, late: false });
    again = true;
    return;
  }
  const update: Update = { action, eager: false, next: undefined, late: false };
  noteLate(update);
  if (hook.queue === null) {
    // Only useState skips a value it has. The next reducer can answer otherwise.
    if (!update.late && hook.rest === null && hook.reducer === basic) {
      try {
        update.next = hook.reducer(hook.value, action);
        update.eager = true;
        if ((owner.flags & DIRTY) === 0 && same(update.next, hook.value)) return;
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
      asks: null,
      dispatch: (action) => dispatch(owner, made, action),
    };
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
    if (rest !== null && hook.asks !== ends) {
      hook.asks = ends;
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
  if (!equalDeps(hook.deps, deps)) {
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
  if (owner.reads === null) owner.reads = [scope];
  else if (!owner.reads.includes(scope)) owner.reads.push(scope);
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

// The promises a unit waits for, by their place in it. One that is made in the render is another one each time, so a Suspense
// that tries again goes on with those from before, as in React.
const attempts = new WeakMap<Unit, Map<number, Thenable>>();
let retries = false;
let usesAt = 0;

function takePromise(owner: Unit, place: number, given: Thenable): unknown {
  const before =
    retries && given.status === undefined ? attempts.get(owner)?.get(place) : undefined;
  // Nobody else hears when the new one fails.
  if (before !== undefined) given.then(noop, noop);
  const promise = before ?? given;
  try {
    return track(promise);
  } catch (error) {
    if (error instanceof Waiting) {
      const known = attempts.get(owner);
      if (known === undefined) attempts.set(owner, new Map([[place, promise]]));
      else known.set(place, promise);
    }
    throw error;
  }
}

function track(promise: Thenable): unknown {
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
  // A thenable can answer at once.
  const { status } = promise as Thenable;
  if (status === 'fulfilled') return promise.value;
  if (status === 'rejected') throw promise.reason;
  throw new Waiting(promise);
}

function readUsable(usable: unknown): unknown {
  if (isThenable(usable)) return takePromise(running(), usesAt++, usable);
  if ((usable as AnyContext | null)?.$$typeof === CONTEXT) return readContext(usable as AnyContext);
  throw new Error(`An unsupported type was passed to use(): ${String(usable)}`);
}

// ---- actions, which can last longer than the function that starts them

// How many still run. They end together, and what a transition set in the meantime shows then, as in React.
let open = 0;
let ends: (() => void)[] = [];

// What was set in a transition. It does not wait for an action that starts after these are over.
let lates: { late: boolean }[] = [];

function endAll(): void {
  if (open > 0) return;
  for (const update of lates) update.late = false;
  lates = [];
  const runs = ends;
  ends = [];
  for (const run of runs) run();
}

function noteLate(update: { late: boolean }): void {
  if (shared.T === null) return;
  update.late = true;
  lates.push(update);
  if (open === 0) later(endAll);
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
  // As React's own startTransition makes it, for the other renderers that read it.
  const transition = {
    types: (before as { types?: unknown } | null)?.types ?? null,
    gesture: null,
    name: null,
    startTime: -1,
    _updatedFibers: new Set(),
  };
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
      const end = subscribe(check);
      // It can have changed before that, or by it.
      check();
      return end;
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
        if (shared.T === null && open === 0) later(done);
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
    const hook = hookOf<CacheHook>(() => ({ is: 'cache', slots: [] }));
    // Empty at first, and after Fast Refresh, when the component can need more of them.
    if (hook.slots.length !== size) hook.slots = new Array(size).fill(EMPTY_CACHE);
    return hook.slots;
  },
};

function checkStore(owner: Unit, hook: StoreHook): void {
  if ((owner.flags & GONE) !== 0) return;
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
  const outer = unit;
  const outerCursor = cursor;
  const outerAgain = again;
  const { H, A } = shared;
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
      usesAt = 0;
      result = component(props, second);
    } while (again);
    if (known !== undefined && known > cursor) {
      if (isDev && (owner.flags & REFRESHED) !== 0) throw new Restart();
      throw new Error('Rendered fewer hooks than expected. Hooks must run in the same order.');
    }
    owner.flags &= ~REFRESHED;
    return result;
  } catch (error) {
    throw asWaiting(error);
  } finally {
    unit = outer;
    cursor = outerCursor;
    again = outerAgain;
    shared.H = H;
    shared.A = A;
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

// What a type in an element runs. A memo around it leaves in comparison how its props are compared.
let comparison: Unit['compare'] = null;
function resolve(elementType: unknown): unknown {
  comparison = null;
  if (!isDev && (typeof elementType === 'string' || typeof elementType === 'function'))
    return elementType;
  let type = latest(resolveLazy(latest(elementType)));
  while ((type as { $$typeof?: symbol } | null)?.$$typeof === MEMO) {
    const wrapped = type as { type: unknown; compare: Unit['compare'] };
    comparison ??= wrapped.compare ?? shallowEqual;
    type = latest(resolveLazy(wrapped.type));
  }
  return type;
}

// Gives the place of a unit to a new one.
function restart(target: Unit): void {
  const parent = target.return as Unit;
  target.elementType = null;
  parent.flags |= STALE;
  schedule(parent);
}

// The unit for a child that is new in its place. Its children come with draw.
function create(parent: Unit, child: unknown, index: number): Unit {
  const { root } = parent;
  let made: Unit;
  if (typeof child === 'string') {
    made = new Unit(TEXT, parent, root);
    made.node = root.host.createText(child);
    made.element = child;
  } else if (isElement(child)) {
    const elementType = child.type;
    const type = resolve(elementType);
    made = new Unit(tagOf(type), parent, root);
    made.type = type;
    made.elementType = elementType;
    made.compare = comparison;
    made.key = child.key;
  } else {
    // A list inside a list.
    made = new Unit(GROUP, parent, root);
    made.type = FRAGMENT;
    made.elementType = FRAGMENT;
  }
  made.index = index;
  made.scope = givenBy(parent) ?? parent.scope;
  return made;
}

const refOf = (props: Props) => props.ref ?? null;

// Draws a unit from an element, new or known. Nothing happens for the element it has.
function draw(target: Unit, child: unknown, isNew: boolean): void {
  if (!isNew && child === target.element && (target.flags & STALE) === 0) return;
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
    if ((target.flags & STALE) !== 0 || (target.flags & DIRTY) !== 0)
      redraw(target, false, before, true);
    return;
  }
  redraw(target, isNew, before, false);
}

// Runs a unit with its props. bySelf: nothing above it changed, only what it holds or reads.
function redraw(target: Unit, isNew: boolean, before: Props, bySelf: boolean): void {
  const { tag, props, root } = target;
  const wasStale = (target.flags & STALE) !== 0;
  target.flags &= ~DIRTY;
  target.flags &= ~STALE;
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
        target.flags |= STALE;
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
      const { host } = root;
      const { children } = props;
      if (isNew) target.node = host.createNode(target.type as string, props, target);
      else if (before !== props) host.updateNode(target.node, props);
      if (target.children.length === 0 && isWords(children)) {
        if (target.words === null) {
          target.words = host.createText(String(children));
          if (isNew) host.setChildren(target.node, [target.words]);
          else reshape(target);
        } else if (before.children !== children) host.updateText(target.words, String(children));
        takeRef(target);
        return;
      }
      if (target.words !== null) {
        target.words = null;
        reshape(target);
      }
      reconcile(target, children, isNew);
      if (isNew && target.children.length > 0) host.setChildren(target.node, hostsOf(target));
      takeRef(target);
      return;
    }
    case PROVIDER: {
      const context = target.type as AnyContext;
      const scope = givenBy(target);
      if (scope === null)
        target.node = {
          context,
          value: props.value,
          from: target,
          up: target.scope,
        } satisfies Scope;
      else if (!same(scope.value, props.value)) provide(scope, props.value);
      reconcile(target, props.children, isNew);
      return;
    }
    case CONSUMER: {
      const { _context: context } = target.type as { _context: AnyContext };
      let content: unknown;
      try {
        content = run(target, () => (props.children as AnyFunction)(readContext(context)), props);
      } catch (error) {
        target.flags |= STALE;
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
  const tell = (from: Unit): void => {
    for (const each of from.children) {
      // Below another provider of it, nobody reads this one.
      if (givenBy(each)?.context === scope.context) continue;
      if (each.reads?.includes(scope)) {
        each.flags |= STALE;
        schedule(each);
      }
      tell(each);
    }
  };
  tell(scope.from);
}

function takeRef(target: Unit): void {
  const ref = refOf(target.props);
  const { refs } = target;
  if (refs === null) {
    if (ref === null) return;
    target.refs = { now: ref, given: null, changed: true, cleanup: null };
  } else {
    if (ref === refs.now) return;
    refs.changed = true;
    refs.now = ref;
  }
  touch(target);
}

function touch(target: Unit): void {
  if ((target.flags & TOUCHED) !== 0) return;
  target.flags |= TOUCHED;
  target.root.touched.push(target);
}

// The view the unit's own views are in has other ones now.
function reshape(from: Unit): void {
  let at: Unit | null = from;
  while (at !== null && at.tag !== HOST && at.tag !== ROOT) at = at.return;
  if (at !== null) at.root.reshaped.add(at);
}

function hostsOf(parent: Unit): unknown[] {
  if (parent.words !== null) return [parent.words];
  const found: unknown[] = [];
  collect(parent.children, found);
  return found;
}

function collect(units: Unit[], found: unknown[]): void {
  for (let at = 0; at < units.length; at++) {
    const each = units[at] as Unit;
    if (each.tag === HOST || each.tag === TEXT) found.push(each.node);
    else collect(each.children, found);
  }
}

const isWords = (child: unknown) =>
  (typeof child === 'string' && child !== '') || typeof child === 'number';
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

function childOf(parent: Unit, given: unknown, at: number): unknown {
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
      if (kind === LAZY) return childOf(parent, resolveLazy(given), at);
      if (kind === CONTEXT)
        return childOf(
          parent,
          asUnit(parent, () => readUsable(given)),
          at,
        );
      if (kind === PORTAL) throw new Error('A portal cannot be drawn in a row.');
      if (isThenable(given)) return childOf(parent, takePromise(parent, -1 - at, given), at);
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

// The children of a unit that had none. They are in reach from the start, for a boundary that has to take them away.
// A new unit draws with its element.
function openOne(target: Unit, child: unknown): void {
  target.element = child;
  if (target.tag === TEXT) return;
  target.props = isElement(child) ? child.props : { children: child };
  redraw(target, true, NO_PROPS, false);
}

function openAll(parent: Unit, content: unknown): void {
  // Until the last of them is there.
  parent.flags |= STALE | MOVED;
  if (isElement(content) || typeof content === 'string' || typeof content === 'number') {
    const child = typeof content === 'number' ? String(content) : content;
    const target = create(parent, child, 0);
    parent.children = [target];
    openOne(target, child);
  } else {
    const list = listOf(content);
    const children: Unit[] = [];
    parent.children = children;
    let waiting: Waiting | null = null;
    for (let index = 0; index < list.length; index++) {
      const child = childOf(parent, list[index], index);
      if (child === null) continue;
      const target = create(parent, child, index);
      children.push(target);
      if (!warms) openOne(target, child);
      else {
        try {
          openOne(target, child);
        } catch (error) {
          if (!(error instanceof Waiting)) throw error;
          waiting ??= error;
        }
      }
    }
    if (waiting !== null) throw waiting;
  }
  parent.flags &= ~(STALE | MOVED);
}

function reconcile(parent: Unit, given: unknown, isNew: boolean): void {
  let content = given;
  // A fragment without a key at the top of a component is only its children.
  while (isElement(content) && content.type === FRAGMENT && content.key === null)
    content = content.props.children;
  const old = parent.children;
  if (old.length === 0) {
    if (isEmpty(content)) return;
    if (isNew) {
      openAll(parent, content);
      return;
    }
  }
  const list = listOf(content);
  const next: Unit[] = [];
  let at = 0;
  let left: Map<string | number, Unit> | null = null;
  let moved = (parent.flags & MOVED) !== 0;
  let last = -1;
  let waiting: Waiting | null = null;
  // One child alone is known by its key wherever it was, as in React.
  if (isElement(content) && !(old[0]?.index === 0 && old[0].key === content.key)) {
    const { key } = content;
    const mate = old.find((each) => each.key === key);
    left = new Map(mate === undefined ? [] : [[key ?? 0, mate]]);
  }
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
      const child = childOf(parent, list[index], index);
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
        target.flags |= KEPT;
        if (target.index < last) moved = true;
        else last = target.index;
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
    parent.children = old.concat(next.filter((each) => (each.flags & KEPT) === 0));
    for (const each of old) each.flags &= ~KEPT;
    parent.flags |= STALE | MOVED;
    throw error;
  }
  parent.children = next;
  parent.flags &= ~MOVED;
  for (const each of old) {
    if ((each.flags & KEPT) !== 0) each.flags &= ~KEPT;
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
  isMounted: (instance: Instance) => partOf(instance._reactInternals)?.mounted === true,
  enqueueSetState: (instance: Instance, payload: unknown, done?: AnyFunction | null) =>
    enqueue(instance, { payload, done, replaces: false, forces: false, late: false }),
  enqueueReplaceState: (instance: Instance, payload: unknown, done?: AnyFunction | null) =>
    enqueue(instance, { payload, done, replaces: true, forces: false, late: false }),
  enqueueForceUpdate: (instance: Instance, done?: AnyFunction | null) =>
    enqueue(instance, { payload: null, done, replaces: false, forces: true, late: false }),
};

function enqueue(instance: Instance, update: ClassUpdate): void {
  const target = instance._reactInternals;
  if ((target.flags & GONE) !== 0) return;
  noteLate(update);
  partOf(target)?.queue.push(update);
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
    partOf(target)?.instance.componentDidCatch !== undefined);

function classProps(target: Unit, props: Props): Props {
  const { defaultProps } = target.type as ClassType;
  if (defaultProps === undefined && !('ref' in props)) return props;
  const { ref: _ref, ...own } = props;
  for (const key in defaultProps) if (own[key] === undefined) own[key] = defaultProps[key];
  return own;
}

function drawClass(target: Unit, isNew: boolean, wasStale: boolean, failed?: boolean): void {
  const type = target.type as ClassType;
  let part = partOf(target);
  const known = part?.given === target.props ? part.instance.props : undefined;
  const props = known ?? classProps(target, target.props);
  const context =
    type.contextType == null
      ? NO_PROPS
      : asUnit(target, () => readContext(type.contextType as AnyContext));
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
        rest: null,
        base: undefined,
        asks: null,
        done: [],
        before: null,
        mounted: false,
        caught: [],
      };
      target.node = part;
      derive(type, instance, props);
      if (type.getDerivedStateFromProps === undefined && !instance.getSnapshotBeforeUpdate) {
        instance.componentWillMount?.();
        instance.UNSAFE_componentWillMount?.();
      }
      takeUpdates(part, props);
      target.flags &= ~DIRTY;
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
      target.flags &= ~DIRTY;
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
    target.flags |= STALE;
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
  const part = partOf(target) as ClassPart;
  const { getDerivedStateFromError } = target.type as ClassType;
  part.caught.push(error);
  if (getDerivedStateFromError !== undefined) {
    const { instance } = part;
    const { props, state } = instance;
    if (part.mounted) part.before ??= { props, state };
    const more = getDerivedStateFromError(error);
    if (more != null) instance.state = { ...(state as object), ...more };
  }
  target.flags &= ~STALE;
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

// True when one of them forces an update. One of an action waits for its end, and those after it run once more then.
function takeUpdates(part: ClassPart, props: Props): boolean {
  const { instance, queue } = part;
  // Those that wait stay as they are while nothing was let go.
  if (queue.length === 0 && (part.rest === null || part.asks === ends)) return false;
  part.queue = [];
  let forced = false;
  let state = part.rest === null ? instance.state : part.base;
  let rest: ClassUpdate[] | null = null;
  for (const update of part.rest === null ? queue : part.rest.concat(queue)) {
    const { payload, done, replaces, forces, late } = update;
    const waits = late && open > 0;
    if (rest === null && waits) {
      rest = [];
      part.base = state;
    }
    rest?.push(update);
    if (waits) continue;
    if (forces) forced = true;
    else {
      const more = typeof payload === 'function' ? payload.call(instance, state, props) : payload;
      if (more != null) state = replaces ? more : { ...(state as object), ...(more as object) };
    }
    if (done != null) part.done.push(done);
    update.done = null;
  }
  if (rest !== null && part.asks !== ends) {
    part.asks = ends;
    atEnd(() => schedule(instance._reactInternals));
  }
  part.rest = rest;
  instance.state = state;
  return forced;
}

// ---- what hides and shows

const groupIn = (parent: Unit, slot: number): Unit => {
  const made = new Unit(GROUP, parent, parent.root);
  made.type = FRAGMENT;
  made.elementType = FRAGMENT;
  made.index = slot;
  made.scope = parent.scope;
  return made;
};

function drawSuspense(target: Unit, isNew: boolean): void {
  const { children } = target.props;
  const content = target.children[0] ?? groupIn(target, 0);
  if (target.children.length === 0) target.children = [content];
  const outer = retries;
  retries = (target.flags & RETRIES) !== 0 || warms;
  target.flags &= ~RETRIES;
  try {
    content.props = { children };
    reconcile(content, children, isNew);
  } catch (error) {
    if (!(error instanceof Waiting)) throw error;
    cover(target, error.promise, isNew);
    return;
  } finally {
    retries = outer;
  }
  content.flags &= ~STALE;
  target.flags |= SHOWN;
  target.node = null;
  if ((target.flags & COVERED) === 0) return;
  uncover(target);
  // The fallback has served.
  const [, spare] = target.children;
  target.children = [content];
  if (spare !== undefined) remove(spare);
  hide(content, false);
  if (!isNew) reshape(target);
}

// Shows the fallback of a Suspense until the promise is settled. The content stays under it, with its state.
function cover(target: Unit, promise: Thenable, isNew: boolean): void {
  const { root } = target;
  const [content] = target.children as [Unit];
  content.flags |= STALE;
  if ((target.flags & COVERED) === 0) {
    target.flags |= COVERED;
    root.covers++;
    if ((target.flags & SHOWN) !== 0) root.conceals.push({ from: content, all: false });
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
  target.node ??= { promises: new WeakSet(), tries: 0 } satisfies Waits;
  const waits = target.node as Waits;
  if (waits.promises.has(promise)) return;
  waits.promises.add(promise);
  const again = () => {
    if ((target.flags & GONE) !== 0 || (target.flags & COVERED) === 0) return;
    target.flags |= STALE | RETRIES;
    if (target.tag === ACTIVITY) target.root.putOff(target);
    else schedule(target);
  };
  const retry = () => {
    waits.promises.delete(promise);
    // Content that asks for something new on every try must not keep everything else from running.
    if (++waits.tries > 5) muchLater(again);
    else again();
  };
  promise.then(retry, retry);
}

function uncover(target: Unit): void {
  target.flags &= ~COVERED;
  target.root.covers--;
  target.root.reveals.push(target.tag === SUSPENSE ? (target.children[0] as Unit) : target);
  if (target.tag === ACTIVITY) target.root.takeUp(target);
}

function drawActivity(target: Unit, isNew: boolean): void {
  const { root, props } = target;
  const hidden = props.mode === 'hidden';
  if (hidden && (target.flags & COVERED) === 0) {
    target.flags |= COVERED;
    root.covers++;
    if (!isNew) root.conceals.push({ from: target, all: true });
  } else if (!hidden && (target.flags & COVERED) !== 0) uncover(target);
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
    if ((at.flags & COVERED) !== 0 && (at.tag === ACTIVITY || at.children[0] === from)) return true;
  }
  return false;
}

// The Suspense that shows its fallback for a unit, or the hidden Activity around it that could not be drawn to its end.
function waitsAround(target: Unit): Unit | null {
  if (target.root.covers === 0) return null;
  let from = target;
  for (let at = target.return; at !== null; from = at, at = at.return) {
    if ((at.flags & COVERED) === 0) continue;
    if (at.tag === ACTIVITY ? (at.flags & STALE) !== 0 : at.children[0] === from) return at;
  }
  return null;
}

// Whether a hidden Activity is around a unit.
function inHidden(target: Unit): boolean {
  if (target.root.covers === 0) return false;
  for (let at = target.return; at !== null; at = at.return)
    if ((at.flags & COVERED) !== 0 && at.tag === ACTIVITY) return true;
  return false;
}

// ---- taking away

function remove(target: Unit): void {
  leave(target);
  target.root.removed.push(target);
}

function leave(target: Unit): void {
  target.flags |= GONE;
  target.flags &= ~DIRTY;
  if ((target.flags & COVERED) !== 0) {
    target.flags &= ~COVERED;
    target.root.covers--;
  }
  for (const each of target.children) leave(each);
}

// Ends what a unit and the ones below it set up, from the top down as React does. Hidden ones ended theirs before.
function disconnect(target: Unit, gone: boolean): void {
  const { hooks: own } = target;
  const part = partOf(target);
  if (own !== null) {
    for (const hook of own)
      if (isEffect(hook) && hook.on && (hook.is === 'layout' || (gone && hook.is === 'insertion')))
        stop(target, hook);
  }
  if (part?.mounted) {
    part.mounted = false;
    const { instance, before } = part;
    const { props, state } = instance;
    // Of a pass that did not go through, it never heard.
    if (before !== null) {
      instance.props = before.props;
      instance.state = before.state;
    }
    safely(target, () => instance.componentWillUnmount?.());
    instance.props = props;
    instance.state = state;
  }
  detach(target);
  for (const each of target.children) {
    if (!gone && (each.flags & COVERED) !== 0 && each.tag === ACTIVITY) continue;
    disconnect(each, gone);
  }
}

// The passive effects of the same units, which end after the commit.
function disconnectPassive(target: Unit): void {
  for (const hook of target.hooks ?? [])
    if (isEffect(hook) && hook.is === 'passive' && hook.on) stop(target, hook);
  for (const each of target.children) disconnectPassive(each);
}

// A press handler or a setState that somebody keeps leads here, and must not hold the row and the list around it.
function letGo(target: Unit): void {
  for (const each of target.children) letGo(each);
  target.children = NONE;
  target.hooks = null;
  target.props = NO_PROPS;
  target.node = null;
  target.element = null;
  target.scope = null;
  target.reads = null;
  target.refs = null;
  target.words = null;
  target.return = null;
  // Whoever gets here asks for GONE first.
  target.root = null as never;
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

function detach(target: Unit): void {
  const { refs } = target;
  if (refs === null || refs.given === null) return;
  const { cleanup, given: ref } = refs;
  refs.given = null;
  refs.cleanup = null;
  safely(target, () => {
    if (typeof cleanup === 'function') cleanup();
    else if (typeof ref === 'function') ref(null);
    else (ref as RefHook).current = null;
  });
}

function attach(target: Unit): void {
  const { refs, root } = target;
  if (refs === null || refs.now === null || refs.given !== null) return;
  const ref = refs.now;
  refs.given = ref;
  const view = target.tag === CLASS ? partOf(target)?.instance : root.host.instanceOf(target.node);
  safely(target, () => {
    if (typeof ref === 'function') {
      const cleanup = ref(view);
      refs.cleanup = typeof cleanup === 'function' ? cleanup : null;
    } else (ref as RefHook).current = view;
  });
}

// An error of an effect goes to a boundary once the commit is through.
function safely(target: Unit, call: () => unknown): void {
  try {
    call();
  } catch (error) {
    // From the first unit that stays, since what is taken away is let go before.
    let from = target;
    while (from.return !== null && (from.return.flags & GONE) !== 0) from = from.return;
    target.root.failed.push({ from, above: from.return, error });
  }
}

// ---- the root

const tooDeep = () =>
  new Error(
    'Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate. React limits the number of nested updates to prevent infinite loops.',
  );

const schedule = (target: Unit): void => {
  if ((target.flags & GONE) !== 0) return;
  if (target.root.nested > 50) {
    target.root.nested = 0;
    throw tooDeep();
  }
  if (inHidden(target)) {
    target.root.putOff(target);
    return;
  }
  if ((target.flags & DIRTY) === 0) {
    target.flags |= DIRTY;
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

function isBelowDirty(target: Unit): boolean {
  for (let at = target.return; at !== null; at = at.return)
    if ((at.flags & DIRTY) !== 0) return true;
  return false;
}

function depthOf(target: Unit): number {
  let depth = 0;
  for (let at = target.return; at !== null; at = at.return) depth++;
  return depth;
}

// Something a commit does at a unit: on the way down to its children, or on the way back up from them.
type Step = { at: Unit; down: boolean; run: () => void };

// The order in which React's walk through the tree gets to two steps.
function order(a: Step, b: Step): number {
  let one = a.at;
  let two = b.at;
  let above = depthOf(one) - depthOf(two);
  for (; above > 0; above--) one = one.return as Unit;
  for (; above < 0; above++) two = two.return as Unit;
  if (one === two) {
    if (a.at === b.at) return Number(b.down) - Number(a.down);
    if (a.at === one) return a.down ? -1 : 1;
    return b.down ? 1 : -1;
  }
  while (one.return !== two.return) {
    one = one.return as Unit;
    two = two.return as Unit;
  }
  return one.index - two.index;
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
  failed: { from: Unit; above: Unit | null; error: unknown }[] = [];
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
    if (isDev) refreshes(this);
    this.top = new Unit(ROOT, null, this);
  }

  // Draws the element now, with every update its effects ask for at once.
  render(element: ReactNode): void {
    this.top.props = { children: element };
    this.top.flags |= STALE;
    if ((this.top.flags & DIRTY) === 0) {
      this.top.flags |= DIRTY;
      this.queue.push(this.top);
    }
    this.flush();
  }

  // Gives a context to everything in the root.
  give(context: unknown, value: unknown): void {
    const known = this.scopes.get(context as AnyContext);
    if (known === undefined) {
      const scope = { context: context as AnyContext, value, from: this.top, up: null };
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
    const failed = this.failed.length > 0;
    if (failed || this.queue.length > 0) this.flush(failed);
    if (this.cold.size > 0) {
      const units = [...this.cold];
      this.cold.clear();
      warms = true;
      try {
        this.drawAgain(units.filter((each) => (each.flags & COVERED) !== 0));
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
        const type = resolve(each.elementType);
        if (type === each.type && comparison === each.compare) continue;
        if (each.tag === CLASS || tagOf(type) !== each.tag) {
          restart(each);
          continue;
        }
        each.type = type;
        each.compare = comparison;
        each.flags |= REFRESHED;
        each.flags |= STALE;
        for (const hook of each.hooks ?? [])
          if (isEffect(hook) || hook.is === 'memo') hook.deps = undefined;
          else if (hook.is === 'cache') hook.slots = [];
        schedule(each);
      }
    };
    look(this.top);
    this.flush();
  }

  private drawAgain(units: Unit[]): void {
    for (const each of units) {
      if ((each.flags & GONE) !== 0 || (each.flags & DIRTY) !== 0) continue;
      if (each.tag === ACTIVITY || each.tag === SUSPENSE) each.flags |= STALE;
      each.flags |= DIRTY;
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

  // What was put off in an Activity that shows again is drawn in the same pass.
  takeUp(shown: Unit): void {
    for (const each of [...this.hidden]) {
      let at: Unit | null = each;
      while (at !== null && at !== shown) at = at.return;
      if (at === null) continue;
      this.hidden.delete(each);
      if (each !== shown) schedule(each);
    }
  }

  request(): void {
    if (this.busy || this.asked) return;
    this.asked = true;
    later(() => {
      this.asked = false;
      this.flush();
    });
  }

  // With counts, the errors that boundaries took before count on.
  private flush(counts = false): void {
    if (this.busy) return;
    this.busy = true;
    if (!counts) this.taken.clear();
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
      for (const each of units) {
        if ((each.flags & (DIRTY | GONE)) !== DIRTY) continue;
        // After the one above it, which can draw it too or take it away.
        if (units.length > 1 && isBelowDirty(each)) {
          this.queue.push(each);
          continue;
        }
        if (++places > 1) this.mixed = true;
        try {
          redraw(each, false, each.props, true);
        } catch (error) {
          this.recover(each, each.return, error);
          continue;
        }
        // It can be what its Suspense waits for.
        const around = waitsAround(each);
        if (around === null) continue;
        around.flags |= STALE;
        if (around.tag === ACTIVITY) this.putOff(around);
        else if ((around.flags & DIRTY) === 0) {
          around.flags |= DIRTY;
          this.queue.push(around);
        }
      }
    }
  }

  // Finds who takes what a unit threw, from the unit up.
  private recover(from: Unit, above: Unit | null, thrown: unknown): void {
    let error = thrown;
    let below = from;
    for (let at = above; at !== null; below = at, at = at.return) {
      try {
        if (error instanceof Waiting) {
          below.flags |= STALE;
          if (at.tag === ACTIVITY && (at.flags & COVERED) !== 0) {
            at.flags |= STALE;
            retryAfter(at, error.promise);
            return;
          }
          if (at.tag !== SUSPENSE || at.children[0] !== below) continue;
          cover(at, error.promise, false);
          return;
        }
        if ((at.flags & GONE) !== 0 || !takesErrors(at)) continue;
        // One whose fallback fails too would take errors for ever.
        const taken = this.taken.get(at) ?? 0;
        if (taken > 50) {
          error = tooDeep();
          continue;
        }
        this.taken.set(at, taken + 1);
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
    for (const { from, above, error } of this.failed.splice(0)) this.recover(from, above, error);
  }

  private commit(): void {
    const { host, removed, conceals, reveals } = this;
    if (reveals.length > 0) {
      this.reveals = [];
      for (const each of reveals) if ((each.flags & GONE) === 0) this.touchAll(each);
      this.mixed = true;
    }
    // What waits for data is told nothing until it shows, when all of it is touched again.
    const touched = this.touched.filter((each) => {
      each.flags &= ~TOUCHED;
      return (each.flags & GONE) === 0 && waitsAround(each) === null;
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
      this.removed = removed.filter((each) => waitsAround(each) !== null);
      this.conceals = conceals.filter(
        ({ from, all }) => all && (from.flags & GONE) === 0 && waitsAround(from) !== null,
      );
      const steps: Step[] = touched.map((at) => ({ at, down: false, run: () => this.endOld(at) }));
      for (const each of removed) {
        if (this.removed.includes(each)) continue;
        let at = each.return as Unit;
        while ((at.flags & GONE) !== 0) at = at.return as Unit;
        steps.push({ at, down: true, run: () => disconnect(each, true) });
        const end = () => {
          disconnectPassive(each);
          letGo(each);
        };
        this.passiveEnds.push({ at, down: true, run: end });
      }
      for (const each of conceals) {
        const { from, all } = each;
        // One that was hidden and shown again under a fallback has nothing to end.
        if (
          (from.flags & GONE) !== 0 ||
          this.conceals.includes(each) ||
          (all && (from.flags & COVERED) === 0)
        )
          continue;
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
      else if ((each.flags & GONE) === 0) host.setChildren(each.node, hostsOf(each));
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
      if ((each.flags & COVERED) === 0) this.hideCovered(each);
      else if (each.tag === ACTIVITY) hide(each, true);
      else {
        hide(each.children[0] as Unit, true);
        if (each.children[1] !== undefined) this.hideCovered(each.children[1]);
      }
    }
  }

  private touchAll(from: Unit): void {
    for (const each of from.children) {
      if ((each.flags & COVERED) !== 0 && each.tag === ACTIVITY) continue;
      this.touchAll(each);
    }
    if (from.hooks !== null || from.tag === CLASS || from.refs !== null) touch(from);
  }

  // Before anything of the last commit ends: snapshots, and the functions events and stores use from now on.
  private prepare(target: Unit): void {
    const { hooks: own } = target;
    const part = partOf(target);
    if ((target.flags & GONE) !== 0) return;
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
    if ((target.flags & GONE) !== 0) return;
    const { refs } = target;
    if (refs?.changed) {
      refs.changed = false;
      detach(target);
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
    if ((target.flags & GONE) !== 0 || isConcealed(target)) return;
    const { hooks: own } = target;
    const part = partOf(target);
    if (own !== null) {
      let waits = false;
      for (const hook of own) {
        if (hook.is === 'layout' && !hook.on) start(target, hook);
        if (hook.is === 'passive' && (hook.next !== null || !hook.on)) waits = true;
        // A store can have changed since it was read.
        if (hook.is === 'store') safely(target, () => checkStore(target, hook));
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

  // How many errors each boundary took, one after the other.
  private readonly taken = new Map<Unit, number>();
  private passiveAsked = false;
  private askPassive(): void {
    if (this.passiveAsked) return;
    this.passiveAsked = true;
    muchLater(() => this.settle());
  }

  // Leaves out the passive effects that wait below a unit, which is taken away before they run.
  forget(from: Unit): void {
    const within = (target: Unit) => {
      for (let at: Unit | null = target; at !== null; at = at.return) if (at === from) return true;
      return false;
    };
    this.passive = this.passive.filter((each) => !within(each));
  }

  private flushPassive(): void {
    this.passiveAsked = false;
    const { passive, passiveEnds } = this;
    if (passive.length === 0 && passiveEnds.length === 0) return;
    this.passive = [];
    this.passiveEnds = [];
    const waits = (target: Unit) => (target.flags & GONE) === 0 && !isConcealed(target);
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
