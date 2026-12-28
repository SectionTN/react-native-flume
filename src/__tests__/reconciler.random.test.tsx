import {
  Activity,
  act,
  Component,
  createContext,
  Fragment,
  forwardRef,
  lazy,
  memo,
  type ReactNode,
  Suspense,
  use,
  useContext,
  useEffect,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ours, print, reacts, type Tree } from './twoReconcilers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A tree of components as data, so that the same one can be drawn by both and changed step by step.
type Spec = { id: number; kind: Kind; keyed: boolean; version: number; children: Spec[] };
const KINDS = [
  'view',
  'text',
  'state',
  'memo',
  'class',
  'reader',
  'provider',
  'fragment',
  'suspense',
  'waits',
  'boundary',
  'throws',
  'activity',
  'ref',
  'store',
  'lazy',
] as const;
type Kind = (typeof KINDS)[number];

const randomOf = (seed: number) => {
  let now = seed >>> 0;
  return (max: number) => {
    now = (now + 0x6d2b79f5) >>> 0;
    let t = now;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % max;
  };
};

// What the host draws, by the name React gives it.
const View = 'view' as unknown as (props: {
  id: number;
  ref?: (view: unknown) => void;
  children?: ReactNode;
}) => ReactNode;

// One renderer with its own components, so nothing is shared but the steps.
function world(tree: Tree) {
  const log: string[] = [];
  const setters = new Map<number, () => void>();
  const Ink = createContext('none');
  const store = { value: 0, listeners: new Set<() => void>() };
  const flags = { broken: new Set<number>(), waits: new Map<number, Promise<string>>() };

  // biome-ignore-start lint/correctness/useExhaustiveDependencies: each component picks its own
  const useLogs = (id: number, deps: unknown[] | undefined, value: unknown) => {
    useInsertionEffect(() => {
      log.push(`insert ${id} ${value}`);
      return () => void log.push(`-insert ${id} ${value}`);
    }, deps);
    useLayoutEffect(() => {
      log.push(`layout ${id} ${value}`);
      return () => void log.push(`-layout ${id} ${value}`);
    }, deps);
    useEffect(() => {
      log.push(`effect ${id} ${value}`);
      return () => void log.push(`-effect ${id} ${value}`);
    }, deps);
  };
  // biome-ignore-end lint/correctness/useExhaustiveDependencies: each component picks its own
  // Only what is mounted can be set: React starts over with what never was.
  const useSetter = (id: number, set: () => void) =>
    useLayoutEffect(() => void setters.set(id, set));
  type Own = { id: number; version: number; children?: ReactNode };

  const State = ({ id, version, children }: Own) => {
    const [n, set] = useState(0);
    const [twice, add] = useReducer((now: number, by: number) => now + by, 0);
    const doubled = useMemo(() => n * 2, [n]);
    const renders = useRef(0);
    renders.current++;
    useSetter(id, () => {
      set((now) => now + 1);
      if (id % 3 === 0) add(2);
      // The same value again changes nothing.
      if (id % 4 === 0) set((now) => now);
    });
    useLogs(id, id % 3 === 0 ? undefined : id % 3 === 1 ? [n] : [], `${n}`);
    useLayoutEffect(() => {
      // An update from an effect, which ends after one round.
      if (id % 5 === 0 && n === 1) set(5);
    }, [n, id]);
    return (
      <View id={id}>
        s{n}.{doubled}.{twice}.{version}
        {children}
      </View>
    );
  };
  const Memo = memo(
    ({ id, version, children }: Own) => {
      const ink = useContext(Ink);
      useLogs(id, [ink], ink);
      return (
        <View id={id}>
          m{version}
          {ink}
          {children}
        </View>
      );
    },
    (a, b) => (a.id % 2 === 0 ? a.version === b.version : a.children === b.children),
  );
  class Classy extends Component<Own, { n: number; from: number }> {
    override state = { n: 0, from: 0 };
    static getDerivedStateFromProps(props: Own) {
      return { from: props.version };
    }
    override shouldComponentUpdate(next: Own, state: { n: number }) {
      return next.id % 2 === 0 || next !== this.props || state.n !== this.state.n;
    }
    override componentDidMount() {
      const { id } = this.props;
      setters.set(id, () =>
        this.setState(
          ({ n }) => ({ n: n + 1 }),
          () => log.push(`set ${id}`),
        ),
      );
      log.push(`mount ${id}`);
    }
    override getSnapshotBeforeUpdate(_props: Own, state: { n: number }) {
      return `snap${state.n}`;
    }
    override componentDidUpdate(props: Own, state: { n: number }, snapshot: string) {
      log.push(`update ${this.props.id} ${props.version} ${state.n} ${snapshot}`);
    }
    override componentWillUnmount() {
      log.push(`unmount ${this.props.id}`);
    }
    override render() {
      const { id, children } = this.props;
      return (
        <View id={id}>
          c{this.state.n}.{this.state.from}
          {children}
        </View>
      );
    }
  }
  const Reader = ({ id, children }: Own) => {
    const ink = use(Ink);
    useLogs(id, [], ink);
    return (
      <>
        r{ink}
        {children}
      </>
    );
  };
  const Provider = ({ id, version, children }: Own) => (
    <Ink value={`${id}:${version % 3}`}>{children}</Ink>
  );
  class Boundary extends Component<Own, { error: string | null }> {
    override state = { error: null as string | null };
    static getDerivedStateFromError(error: Error) {
      return { error: error.message };
    }
    override componentDidCatch(error: Error) {
      log.push(`caught ${this.props.id} ${error.message}`);
    }
    override componentDidMount() {
      const { id } = this.props;
      setters.set(id, () => this.setState({ error: null }));
    }
    override render() {
      return this.state.error === null ? this.props.children : `failed ${this.state.error}`;
    }
  }
  const Throws = ({ id, version, children }: Own) => {
    const [n, set] = useState(0);
    useSetter(id, () => set(n + 1));
    useLogs(id, [n], n);
    if (flags.broken.has(id)) throw new Error(`broken ${id}`);
    return (
      <View id={id}>
        t{n}.{version}
        {children}
      </View>
    );
  };
  const Waits = ({ id, version, children }: Own) => {
    const [n, set] = useState(0);
    useSetter(id, () => set(n + 1));
    const promise = flags.waits.get(id);
    const said = promise === undefined ? 'now' : use(promise);
    useLogs(id, [n], n);
    return (
      <View id={id}>
        w{n}.{version}
        {said}
        {children}
      </View>
    );
  };
  const Forward = forwardRef<unknown, Own>(({ id, children }, ref) => {
    useImperativeHandle(ref, () => `handle ${id}`, [id]);
    return (
      <View id={id} ref={(view: unknown) => void log.push(`view ${id} ${view !== null}`)}>
        {children}
      </View>
    );
  });
  const refs = new Map<number, (value: unknown) => undefined | (() => void)>();
  const refOf = (id: number) => {
    const known = refs.get(id);
    if (known !== undefined) return known;
    const ref = (value: unknown) => {
      log.push(`ref ${id} ${value}`);
      return id % 2 === 0 ? () => void log.push(`-ref ${id}`) : undefined;
    };
    refs.set(id, ref);
    return ref;
  };
  const Store = ({ id, children }: Own) => {
    const value = useSyncExternalStore(
      (listener) => {
        store.listeners.add(listener);
        return () => store.listeners.delete(listener);
      },
      () => (id % 2 === 0 ? store.value : store.value % 2),
    );
    useLogs(id, [value], value);
    return (
      <View id={id}>
        x{value}
        {children}
      </View>
    );
  };
  const Late = lazy(() => Promise.resolve({ default: State }));

  const draw = (spec: Spec): ReactNode => {
    const { id, kind, keyed, version } = spec;
    const key = keyed ? `k${id}` : undefined;
    const children = spec.children.map(draw);
    const own = { id, version };
    switch (kind) {
      case 'view':
        return (
          <View key={key} id={id}>
            {children}
          </View>
        );
      case 'text':
        return version % 4 === 3 ? null : `t${id}.${version}`;
      case 'state':
        return (
          <State key={key} {...own}>
            {children}
          </State>
        );
      case 'memo':
        return (
          <Memo key={key} {...own}>
            {children}
          </Memo>
        );
      case 'class':
        return (
          <Classy key={key} {...own}>
            {children}
          </Classy>
        );
      case 'reader':
        return (
          <Reader key={key} {...own}>
            {children}
          </Reader>
        );
      case 'provider':
        return (
          <Provider key={key} {...own}>
            {children}
          </Provider>
        );
      case 'fragment':
        return <Fragment key={key}>{children}</Fragment>;
      case 'suspense':
        return (
          <Suspense key={key} fallback={<State id={id + 1000} version={version} />}>
            {children}
          </Suspense>
        );
      case 'waits':
        return (
          <Waits key={key} {...own}>
            {children}
          </Waits>
        );
      case 'boundary':
        return (
          <Boundary key={key} {...own}>
            {children}
          </Boundary>
        );
      case 'throws':
        return (
          <Throws key={key} {...own}>
            {children}
          </Throws>
        );
      case 'activity':
        return (
          <Activity key={key} mode={version % 2 === 0 ? 'visible' : 'hidden'}>
            {children}
          </Activity>
        );
      case 'ref':
        return (
          <Forward key={key} ref={version % 5 === 4 ? null : refOf(id)} {...own}>
            {children}
          </Forward>
        );
      case 'store':
        return (
          <Store key={key} {...own}>
            {children}
          </Store>
        );
      case 'lazy':
        return (
          <Suspense key={key} fallback="late">
            <Late {...own}>{children}</Late>
          </Suspense>
        );
    }
  };
  return { tree, log, setters, store, flags, draw };
}

const allOf = (spec: Spec): Spec[] => [spec, ...spec.children.flatMap(allOf)];

async function play(seed: number, steps: number, kinds: readonly Kind[]) {
  const random = randomOf(seed);
  let ids = 0;
  const make = (depth: number): Spec => {
    const kind = kinds[random(kinds.length)] as Kind;
    const count = kind === 'text' || depth > 4 ? 0 : random(4);
    return {
      id: ++ids,
      kind,
      keyed: random(2) === 0,
      version: 0,
      children: Array.from({ length: count }, () => make(depth + 1)),
    };
  };
  const top: Spec = { id: 0, kind: 'boundary', keyed: false, version: 0, children: [] };
  top.children = Array.from({ length: 4 }, () => make(1));
  const worlds = [world(reacts()), world(ours())] as const;
  const story: string[] = [];
  // What an error or a fallback takes away can end in another order.
  const inOrder = !kinds.includes('throws') && !kinds.includes('waits');
  const settles = new Map<number, ((value: string) => void)[]>();

  const inBoth = async (what: string, run: (one: (typeof worlds)[number]) => void) => {
    story.push(what);
    for (const one of worlds) {
      await act(async () => {
        run(one);
      });
    }
    const [react, own] = worlds.map((one) => ({
      drawn: print(one.tree.children, !kinds.includes('waits')),
      log: inOrder ? one.log.splice(0) : one.log.splice(0).sort(),
      errors: one.tree.errors.splice(0),
    }));
    expect({ seed, story, ...own }).toEqual({ seed, story, ...react });
  };
  const drawAll = (what: string) =>
    inBoth(what, (one) =>
      // As a row always has one around it.
      one.tree.render(<Suspense fallback="waits">{one.draw(top)}</Suspense>),
    );

  await drawAll('mount');
  for (let step = 0; step < steps; step++) {
    const all = allOf(top);
    const some = all[random(all.length)] as Spec;
    switch (random(9)) {
      case 0:
      case 1:
      case 2:
        await inBoth(`set ${some.kind} ${some.id}`, (one) => one.setters.get(some.id)?.());
        break;
      case 3: {
        some.version++;
        await drawAll(`version ${some.kind} ${some.id}`);
        break;
      }
      case 4: {
        const from = random(some.children.length + 1);
        const [taken] = some.children.splice(from, 1);
        if (taken !== undefined) some.children.splice(random(some.children.length + 1), 0, taken);
        await drawAll(`move in ${some.kind} ${some.id}`);
        break;
      }
      case 5: {
        if (some.kind !== 'text')
          some.children.splice(random(some.children.length + 1), 0, make(3));
        await drawAll(`add to ${some.kind} ${some.id}`);
        break;
      }
      case 6: {
        some.children.splice(random(some.children.length + 1), 1);
        await drawAll(`remove from ${some.kind} ${some.id}`);
        break;
      }
      case 7: {
        await inBoth('store', (one) => {
          one.store.value++;
          for (const listener of one.store.listeners) listener();
        });
        break;
      }
      default: {
        const breaks = some.kind === 'throws';
        if (breaks) {
          for (const one of worlds) {
            if (!one.flags.broken.delete(some.id)) one.flags.broken.add(some.id);
          }
        } else if (some.kind === 'waits') {
          const waiting = settles.get(some.id);
          if (waiting !== undefined) {
            settles.delete(some.id);
            await inBoth(`settle ${some.id}`, () => {});
            story.push(`resolve ${some.id}`);
            for (const settle of waiting) settle(`got${step}`);
            await inBoth('resolved', () => {});
            break;
          }
          const list: ((value: string) => void)[] = [];
          settles.set(some.id, list);
          for (const one of worlds)
            one.flags.waits.set(some.id, new Promise((done) => list.push(done)));
        }
        some.version++;
        await drawAll(`${breaks ? 'break' : 'change'} ${some.kind} ${some.id}`);
      }
    }
  }
}

const BASIC: readonly Kind[] = ['view', 'text', 'state', 'memo', 'reader', 'provider', 'fragment'];

describe('the reconciler of the rows does what React does', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const seeds = Number(process.env.FLUME_SEEDS ?? 60);
  const from = Number(process.env.FLUME_FROM ?? 1);
  const list = Array.from({ length: seeds }, (_, i) => from + i);
  const run = (name: string, kinds: readonly Kind[]) =>
    it(name, async () => {
      for (const seed of list) await play(seed, 40, kinds);
    }, 120_000);

  run('with state, memo and context', BASIC);
  run('with classes, refs and stores', [...BASIC, 'class', 'ref', 'store']);
  run('with errors', [...BASIC, 'class', 'boundary', 'throws', 'ref']);
  run('with hidden parts', [...BASIC, 'class', 'activity', 'ref', 'store']);
  run('with parts that wait', [...BASIC, 'class', 'suspense', 'waits', 'ref', 'lazy']);
  run('with everything', KINDS);
});
