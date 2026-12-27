import * as React from 'react';

// Runs a component outside of React. The hooks that only read or compute are answered here, any other one stops the run.

type Hooks = Record<string, unknown>;
type Internals = { H: Hooks | null };
type Context = { $$typeof?: symbol };

const KEY = '__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE';
const CONTEXT = Symbol.for('react.context');
const EMPTY = Symbol.for('react.memo_cache_sentinel');

// Thrown by a hook that needs React.
export class NeedsReact {
  constructor(readonly why: string) {}
}

// Thrown by a context that can only be read while the list renders. The row waits for that.
export class NeedsRender {}

// Where React keeps the hooks of the component it renders. Undefined in a React this does not know, and rows stay with React then.
const internals = ((): Internals | undefined => {
  const found = (React as unknown as Record<string, Internals | undefined>)[KEY];
  return found !== undefined && 'H' in found ? found : undefined;
})();

export const canRunRows = internals !== undefined && typeof React.use === 'function';

const NEEDS_REACT = [
  'useState',
  'useReducer',
  'useRef',
  'useEffect',
  'useLayoutEffect',
  'useInsertionEffect',
  'useImperativeHandle',
  'useSyncExternalStore',
  'useTransition',
  'useDeferredValue',
  'useId',
  'useOptimistic',
  'useActionState',
  'useFormState',
  'useHostTransitionStatus',
  'useEffectEvent',
  'useCacheRefresh',
];

export type ReadContext = (context: Context) => unknown;

function answersFor(read: ReadContext): Hooks {
  const hooks: Hooks = {
    readContext: read,
    useContext: read,
    use: (from: Context) => {
      if (from?.$$typeof === CONTEXT) return read(from);
      throw new NeedsReact('use of a promise');
    },
    useMemo: (compute: () => unknown) => compute(),
    useCallback: (callback: unknown) => callback,
    useDebugValue: () => {},
    // React Compiler's cache. Empty each time, so the component computes everything.
    useMemoCache: (size: number) => new Array(size).fill(EMPTY),
  };
  for (const name of NEEDS_REACT) {
    hooks[name] = () => {
      throw new NeedsReact(name);
    };
  }
  return hooks;
}

export type Run = <Props>(
  component: (props: Props, ref?: undefined) => unknown,
  props: Props,
) => unknown;

// A runner whose components read their contexts through read, which may call a hook of the component that renders now.
export function rowRunner(read: ReadContext): Run {
  const react = internals as Internals;
  const answers = answersFor((context) => {
    const own = react.H;
    react.H = outer;
    try {
      return read(context);
    } finally {
      react.H = own;
    }
  });
  let outer: Hooks | null = null;
  return (component, props) => {
    const before = react.H;
    if (before !== answers) outer = before;
    react.H = answers;
    try {
      return component(props, undefined);
    } finally {
      react.H = before;
    }
  };
}
