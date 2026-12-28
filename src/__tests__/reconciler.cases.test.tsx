import {
  Activity,
  act,
  Component,
  createContext,
  createRef,
  Fragment,
  forwardRef,
  lazy,
  memo,
  PureComponent,
  type ReactNode,
  Suspense,
  startTransition,
  use,
  useActionState,
  useCallback,
  useContext,
  useDebugValue,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useReducer,
  useState,
  useSyncExternalStore,
  useTransition,
} from 'react';
import * as compiler from 'react/compiler-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ours, print, reacts, type Tree } from './twoReconcilers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Log = (...said: unknown[]) => void;
// Draws an element, or runs something, and notes what shows after it.
type Do = (what: ReactNode | (() => unknown)) => Promise<void>;
type Case = (run: Do, log: Log) => Promise<void> | void;

const View = 'view' as unknown as (props: {
  id?: string;
  ref?: unknown;
  children?: ReactNode;
}) => ReactNode;

async function told(tree: Tree, scenario: Case): Promise<string[]> {
  const lines: string[] = [];
  const log: Log = (...said) => {
    lines.push(said.join(' '));
  };
  const run: Do = async (what) => {
    const errors = tree.errors;
    // React gives act what no boundary took.
    try {
      await act(async () => {
        if (typeof what === 'function') await what();
        else tree.render(what);
      });
    } catch (error) {
      for (const each of error instanceof AggregateError ? error.errors : [error])
        errors.push(each.message);
    }
    lines.push(`= ${print(tree.children, false)}`);
    for (const error of errors.splice(0)) lines.push(`! ${error}`);
  };
  await scenario(run, log);
  return lines;
}

const both = (name: string, scenario: Case) =>
  it(name, async () => {
    const react = await told(reacts(), scenario);
    expect(await told(ours(), scenario)).toEqual(react);
    // A case that says nothing proves nothing.
    expect(react.length).toBeGreaterThan(1);
  });

class Boundary extends Component<{ log?: Log; children?: ReactNode }, { error: unknown }> {
  override state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  override componentDidCatch(error: unknown) {
    this.props.log?.('caught', (error as Error).message);
  }
  override render() {
    const { error } = this.state;
    return error === null ? this.props.children : `failed: ${(error as Error).message}`;
  }
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe('the reconciler of the rows, next to React', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('state', () => {
    both('sets state while it renders', async (run, log) => {
      const Row = ({ to }: { to: number }) => {
        const [seen, see] = useState(to);
        const [count, add] = useReducer((n: number, by: number) => n + by, 0);
        log('render', to, seen, count);
        if (seen !== to) {
          see(to);
          add(1);
        }
        return `${seen}:${count}`;
      };
      await run(<Row to={1} />);
      await run(<Row to={2} />);
      await run(<Row to={5} />);
    });

    both('stops a component that sets its state on every render', async (run, log) => {
      const Row = () => {
        const [n, set] = useState(0);
        set(n + 1);
        return n;
      };
      await run(
        <Boundary log={log}>
          <Row />
        </Boundary>,
      );
    });

    both('stops an effect that updates after every commit', async (run, log) => {
      const Row = () => {
        const [n, set] = useState(0);
        useLayoutEffect(() => set(n + 1));
        return n > 40 ? 'many' : 'few';
      };
      await run(
        <Boundary log={() => log('caught')}>
          <Row />
        </Boundary>,
      );
    });

    both('does not render for the state it has', async (run, log) => {
      let set: (n: number) => void = () => {};
      const Row = () => {
        const [n, change] = useState(0);
        set = change;
        // React can render once more than it has to, and shows nothing of it.
        useEffect(() => log('effect', n));
        return n;
      };
      await run(<Row />);
      await run(() => set(0));
      await run(() => set(1));
      await run(() => set(1));
      await run(() => set(1));
      await run(() => {
        set(2);
        set(1);
      });
    });

    both('keeps the order of updates and takes a new reducer', async (run) => {
      let send: (by: number) => void = () => {};
      const Row = ({ times }: { times: number }) => {
        const [n, change] = useReducer((now: number, by: number) => now * times + by, 1);
        send = change;
        return n;
      };
      await run(<Row times={2} />);
      await run(() => {
        send(1);
        send(3);
      });
      await run(<Row times={10} />);
      await run(() => send(4));
    });

    both('starts a reducer and a state with a function', async (run) => {
      const Row = () => {
        const [a] = useState(() => 'made');
        const [b] = useReducer(
          (now: string) => now,
          'x',
          (from) => `${from}!`,
        );
        return a + b;
      };
      await run(<Row />);
      await run(<Row />);
    });
  });

  describe('memo', () => {
    both('keeps a memo, a callback and a compiler cache', async (run, log) => {
      const seen = new Set<unknown>();
      const Row = ({ a, b }: { a: number; b: number }) => {
        const sum = useMemo(() => {
          log('sum', a);
          return { a };
        }, [a]);
        const call = useCallback(() => b, [b]);
        const cache = (compiler as unknown as { c: (size: number) => unknown[] }).c(2);
        if (cache[0] !== a) {
          cache[0] = a;
          cache[1] = { a };
          log('cache', a);
        }
        seen.add(sum).add(call).add(cache[1]);
        useDebugValue(a);
        return `${a}${b}`;
      };
      await run(<Row a={1} b={1} />);
      await run(<Row a={1} b={2} />);
      await run(<Row a={2} b={2} />);
      log('kept', seen.size);
    });

    both('reaches a reader of a context under a memo', async (run, log) => {
      const Ink = createContext('none');
      const Leaf = () => {
        log('leaf');
        return useContext(Ink);
      };
      const Middle = memo(() => {
        log('middle');
        return (
          <View>
            <Leaf />
            <Ink.Consumer>{(ink) => `(${ink})`}</Ink.Consumer>
          </View>
        );
      });
      const App = ({ ink }: { ink: string }) => (
        <Ink value={ink}>
          <Middle />
          <Ink.Provider value={`in ${ink}`}>
            <Middle />
          </Ink.Provider>
        </Ink>
      );
      await run(<App ink="red" />);
      await run(<App ink="blue" />);
      await run(<App ink="blue" />);
    });

    both('skips a pure class whose props and state are equal', async (run, log) => {
      class Pure extends PureComponent<{ a: number; b?: object }> {
        override render() {
          log('render', this.props.a);
          return this.props.a;
        }
      }
      await run(<Pure a={1} />);
      await run(<Pure a={1} />);
      await run(<Pure a={2} />);
      await run(<Pure a={2} b={{}} />);
      await run(<Pure a={2} b={{}} />);
    });
  });

  describe('classes', () => {
    both('run the old lifecycles', async (run, log) => {
      class Old extends Component<{ a: number }, { n: number }> {
        static defaultProps = { extra: 'yes' };
        override state = { n: 0 };
        UNSAFE_componentWillMount() {
          log('will mount');
          this.setState({ n: 1 });
        }
        UNSAFE_componentWillReceiveProps(next: { a: number }) {
          log('will receive', next.a);
          this.setState({ n: next.a * 10 });
        }
        override shouldComponentUpdate(next: { a: number }, state: { n: number }) {
          log('should', next.a, state.n);
          return next.a !== 3;
        }
        UNSAFE_componentWillUpdate(next: { a: number }, state: { n: number }) {
          log('will update', next.a, state.n);
        }
        override componentDidUpdate(before: { a: number }, state: { n: number }) {
          log('did update', before.a, state.n);
        }
        override render() {
          return `${this.props.a}.${this.state.n}.${(this.props as { extra?: string }).extra}`;
        }
      }
      await run(<Old a={1} />);
      await run(<Old a={2} />);
      await run(<Old a={3} />);
      await run(<Old a={4} />);
    });

    both('call back after setState, forceUpdate and replaced state', async (run, log) => {
      const row = createRef<Row>();
      class Row extends Component<object, { n: number; kept?: string }> {
        override state = { n: 0, kept: 'kept' };
        override shouldComponentUpdate() {
          return false;
        }
        override componentDidMount() {
          log('mount');
          this.setState({ n: 1 }, () => log('in mount', this.state.n));
        }
        override render() {
          return `${this.state.n}${this.state.kept}`;
        }
      }
      await run(<Row ref={row} />);
      await run(() => row.current?.setState({ n: 2 }, () => log('two', row.current?.state.n)));
      await run(() => row.current?.forceUpdate(() => log('forced')));
      await run(() => row.current?.setState(null, () => log('none')));
      await run(() => row.current?.setState((state) => ({ n: state.n + 1 })));
      await run(() => row.current?.forceUpdate());
    });

    both('read a context through contextType', async (run, log) => {
      const Ink = createContext('none');
      class Row extends Component {
        static override contextType = Ink;
        override componentDidUpdate() {
          log('updated', this.context);
        }
        override render() {
          return String(this.context);
        }
      }
      const kept = <Row />;
      await run(<Ink value="a">{kept}</Ink>);
      await run(<Ink value="b">{kept}</Ink>);
      await run(<Ink value="b">{kept}</Ink>);
    });
  });

  describe('refs', () => {
    both('give a view, a handle and their cleanups', async (run, log) => {
      const kept = createRef<{ hello: string }>();
      const Handle = forwardRef<{ hello: string }, { name: string }>(({ name }, ref) => {
        useImperativeHandle(ref, () => ({ hello: name }), [name]);
        return null;
      });
      const ref = (view: { props: { id?: string } } | null) => {
        log('ref', view?.props.id);
        return () => log('cleanup');
      };
      const App = ({ id, on }: { id: string; on: boolean }) => (
        <View>
          <View id={id} ref={on ? ref : (view: unknown) => void log('other', view !== null)} />
          <Handle ref={kept} name={id} />
        </View>
      );
      await run(<App id="a" on />);
      log(kept.current?.hello);
      await run(<App id="b" on />);
      log(kept.current?.hello);
      await run(<App id="b" on={false} />);
      await run(null);
      log(String(kept.current));
    });
  });

  describe('stores', () => {
    const storeOf = (first: number) => {
      const listeners = new Set<() => void>();
      let value = first;
      return {
        listeners,
        read: () => value,
        set: (next: number) => {
          value = next;
          for (const listener of listeners) listener();
        },
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => void listeners.delete(listener);
        },
      };
    };

    both('see a change between the render and the subscription', async (run, log) => {
      const store = storeOf(0);
      const Reader = () => {
        const value = useSyncExternalStore(store.subscribe, store.read);
        log('render', value);
        return value;
      };
      const Writer = () => {
        useLayoutEffect(() => store.set(1), []);
        return null;
      };
      await run(
        <>
          <Reader />
          <Writer />
          <Reader />
        </>,
      );
      log(store.listeners.size);
      await run(() => store.set(1));
      await run(() => store.set(2));
      await run(null);
      log(store.listeners.size);
    });

    both('move to another store', async (run, log) => {
      const one = storeOf(1);
      const two = storeOf(2);
      const Reader = ({ from }: { from: typeof one }) =>
        useSyncExternalStore(from.subscribe, from.read);
      await run(<Reader from={one} />);
      await run(<Reader from={two} />);
      log(one.listeners.size, two.listeners.size);
      await run(() => one.set(5));
      await run(() => two.set(6));
    });
  });

  describe('effects', () => {
    both('see the newest props in an effect event', async (run, log) => {
      const Row = ({ a, b }: { a: number; b: number }) => {
        const tell = useEffectEvent(() => log('event', a, b));
        // biome-ignore lint/correctness/useExhaustiveDependencies: it runs again for a
        useEffect(() => tell(), [a]);
        return a;
      };
      await run(<Row a={1} b={1} />);
      await run(<Row a={1} b={2} />);
      await run(<Row a={2} b={3} />);
    });

    both('settle when each one updates another component', async (run, log) => {
      let up: (n: number) => void = () => {};
      const First = () => {
        const [n, set] = useState(0);
        up = set;
        useEffect(() => {
          log('first', n);
          return () => log('-first', n);
        }, [n]);
        return n;
      };
      const Second = ({ n }: { n: number }) => {
        useLayoutEffect(() => up(n), [n]);
        useEffect(() => {
          log('second', n);
          up(n * 10);
        }, [n]);
        return null;
      };
      const App = ({ n }: { n: number }) => (
        <>
          <First />
          <Second n={n} />
        </>
      );
      await run(<App n={1} />);
      await run(<App n={2} />);
      await run(<App n={2} />);
    });
  });

  describe('errors', () => {
    const Throws = ({ when, at }: { when: boolean; at: string }) => {
      useLayoutEffect(() => {
        if (when && at === 'layout') throw new Error('layout');
        return () => {
          if (at === 'layout end') throw new Error('layout end');
        };
      });
      useEffect(() => {
        if (when && at === 'effect') throw new Error('effect');
        return () => {
          if (at === 'effect end') throw new Error('effect end');
        };
      });
      if (when && at === 'render') throw new Error('render');
      return <View ref={when && at === 'ref' ? () => throwIt('ref') : null}>fine</View>;
    };
    const throwIt = (message: string) => {
      throw new Error(message);
    };
    for (const at of ['render', 'layout', 'layout end', 'effect', 'effect end', 'ref']) {
      both(`reach a boundary from ${at}`, async (run, log) => {
        const App = ({ when }: { when: boolean }) => (
          <View>
            <Boundary log={log}>
              <Throws when={when} at={at} />
            </Boundary>
            beside
          </View>
        );
        await run(<App when={false} />);
        await run(<App when />);
        await run(<App when={false} />);
      });
      both(`end the tree without a boundary, from ${at}`, async (run) => {
        await run(<Throws when={false} at={at} />);
        await run(<Throws when at={at} />);
        await run('again');
      });
    }

    both('go to the next boundary when one fails itself', async (run, log) => {
      class Bad extends Component<{ children: ReactNode }, { bad: boolean }> {
        override state = { bad: false };
        static getDerivedStateFromError() {
          return { bad: true };
        }
        override render() {
          if (this.state.bad) throw new Error('worse');
          return this.props.children;
        }
      }
      await run(
        <Boundary log={log}>
          <Bad>
            <Throws when at="render" />
          </Bad>
        </Boundary>,
      );
    });

    both('are taken by a class with only componentDidCatch', async (run, log) => {
      class Catches extends Component<{ children: ReactNode }, { bad?: string }> {
        override state = { bad: undefined as string | undefined };
        override componentDidCatch(error: Error) {
          log('caught', error.message);
          this.setState({ bad: error.message });
        }
        override render() {
          return this.state.bad ?? this.props.children;
        }
      }
      await run(
        <Catches>
          <Throws when at="render" />
        </Catches>,
      );
    });

    both('come from an update and leave the rest', async (run, log) => {
      let fail: () => void = () => {};
      const Row = () => {
        const [bad, set] = useState(false);
        fail = () => set(true);
        if (bad) throw new Error('later');
        return 'row';
      };
      await run(
        <>
          <Boundary log={log}>
            <Row />
          </Boundary>
          <View>kept</View>
        </>,
      );
      await run(() => fail());
    });
  });

  describe('promises', () => {
    both('wait for one, then show what it gives or how it fails', async (run, log) => {
      let give: (value: string) => void = () => {};
      let fail: (error: Error) => void = () => {};
      const good = new Promise<string>((done) => {
        give = done;
      });
      const bad = new Promise<string>((_, failed) => {
        fail = failed;
      });
      const Row = ({ of }: { of: Promise<string> }) => {
        const [n] = useState(7);
        useLayoutEffect(() => {
          log('layout');
          return () => log('-layout');
        }, []);
        return `${use(of)}${n}`;
      };
      const App = ({ of }: { of: Promise<string> }) => (
        <Boundary log={log}>
          <Suspense fallback="wait">
            <Row of={of} />
          </Suspense>
        </Boundary>
      );
      await run(<App of={good} />);
      await run(() => give('good'));
      await run(<App of={bad} />);
      await run(() => fail(new Error('bad')));
    });

    both('draw a promise and a context given as children', async (run) => {
      const Ink = createContext('ink');
      const given = Promise.resolve(<View id="late" />);
      await run(
        <Suspense fallback="wait">
          {given as unknown as ReactNode}
          {Ink as unknown as ReactNode}
        </Suspense>,
      );
      await run(() => wait(1));
    });

    both('load a component, or fail to', async (run, log) => {
      const Good = lazy(async () => ({ default: ({ a }: { a: number }) => a }));
      const Bad = lazy<() => ReactNode>(async () => {
        throw new Error('no module');
      });
      const App = ({ a, bad }: { a: number; bad?: boolean }) => (
        <Boundary log={log}>
          <Suspense fallback="load">{bad ? <Bad /> : <Good a={a} />}</Suspense>
        </Boundary>
      );
      await run(<App a={1} />);
      await run(<App a={2} />);
      await run(<App a={2} bad />);
    });

    both('are thrown, as older libraries do', async (run) => {
      let done = false;
      let finish: () => void = () => {};
      const loading = new Promise<void>((end) => {
        finish = () => {
          done = true;
          end();
        };
      });
      const Row = () => {
        if (!done) throw loading;
        return 'loaded';
      };
      await run(
        <Suspense fallback="wait">
          <Row />
        </Suspense>,
      );
      await run(() => finish());
    });
  });

  describe('transitions and actions', () => {
    both('say that they are pending', async (run, log) => {
      let go: () => void = () => {};
      let finish: () => void = () => {};
      const Row = () => {
        const [pending, start] = useTransition();
        const [n, set] = useState(0);
        go = () =>
          start(async () => {
            await new Promise<void>((done) => {
              finish = done;
            });
            startTransition(() => set(1));
          });
        log('render', pending, n);
        return `${pending ? 'pending' : 'idle'} ${n}`;
      };
      await run(<Row />);
      await run(() => go());
      await run(() => finish());
    });

    both('show an optimistic value until the action ends', async (run) => {
      let send: (text: string) => void = () => {};
      let finish: () => void = () => {};
      const Row = () => {
        const [list, set] = useState(['a']);
        const [shown, add] = useOptimistic(list, (now: string[], text: string) => [
          ...now,
          `${text}?`,
        ]);
        send = (text) =>
          startTransition(async () => {
            add(text);
            await new Promise<void>((done) => {
              finish = done;
            });
            startTransition(() => set((now) => [...now, text]));
          });
        return shown.join(',');
      };
      await run(<Row />);
      await run(() => send('b'));
      await run(() => finish());
    });

    both('run one action after the other', async (run) => {
      let send: (by: number) => void = () => {};
      const Row = () => {
        const [sum, add, pending] = useActionState(async (now: number, by: number) => {
          await wait(1);
          return now + by;
        }, 0);
        send = (by) => startTransition(() => add(by));
        return `${sum}${pending ? ' pending' : ''}`;
      };
      await run(<Row />);
      await run(async () => {
        send(1);
        send(2);
        await wait(10);
      });
    });

    both('hold what an action sets until it ends, and not what else is set', async (run, log) => {
      const finish: (() => void)[] = [];
      let go: (by: number) => void = () => {};
      let set: (next: (now: string) => string) => void = () => {};
      let send: (by: number) => void = () => {};
      const pause = () => new Promise<void>((done) => finish.push(done));
      const Row = () => {
        const [pending, start] = useTransition();
        const [text, change] = useState('');
        const [guess, suppose] = useOptimistic(text, (now, add: string) => `${now}(${add})`);
        const [sum, add, adds] = useActionState(async (now: number, by: number) => {
          await pause();
          return now + by;
        }, 0);
        set = change;
        send = (by) => startTransition(() => add(by));
        go = (by) =>
          start(async () => {
            suppose(`${by}`);
            change((now) => `${now}[${by}`);
            await pause();
            startTransition(() => change((now) => `${now}${by}]`));
          });
        const said = `${pending} ${text} ${guess} ${sum} ${adds}`;
        useLayoutEffect(() => log('shows', said), [said]);
        return said;
      };
      await run(<Row />);
      await run(() => go(1));
      await run(() => set((now) => `${now}a`));
      await run(() => go(2));
      await run(() => finish.shift()?.());
      await run(() => set((now) => `${now}b`));
      await run(() => finish.shift()?.());
      await run(() => {
        send(1);
        send(5);
      });
      await run(() => finish.shift()?.());
      await run(() => finish.shift()?.());
    });

    both('stop a line of actions at the first that fails', async (run, log) => {
      let send: (by: number) => void = () => {};
      const Row = () => {
        const [sum, add, pending] = useActionState(async (now: number, by: number) => {
          log('run', by);
          await wait(1);
          if (by < 0) throw new Error('negative');
          return now + by;
        }, 0);
        send = (by) => startTransition(() => add(by));
        return `${sum} ${pending}`;
      };
      await run(
        <Boundary log={log}>
          <Row />
        </Boundary>,
      );
      await run(async () => {
        send(1);
        send(-1);
        send(2);
        await wait(20);
      });
    });

    both('throw what an action throws', async (run, log) => {
      let go: (async: boolean) => void = () => {};
      const Row = () => {
        const [pending, start] = useTransition();
        go = (late) =>
          start(
            late
              ? async () => {
                  await wait(1);
                  throw new Error('late');
                }
              : () => {
                  throw new Error('now');
                },
          );
        return `${pending}`;
      };
      const App = ({ id }: { id: string }) => (
        <Boundary key={id} log={log}>
          <Row />
        </Boundary>
      );
      await run(<App id="a" />);
      await run(() => go(false));
      await run(<App id="b" />);
      await run(async () => {
        go(true);
        await wait(10);
      });
    });

    both('defer a value', async (run) => {
      const Row = ({ a }: { a: number }) => useDeferredValue(a);
      const Starts = ({ a }: { a: number }) => useDeferredValue(a, 0);
      const App = ({ a }: { a: number }) => (
        <>
          <Row a={a} />
          <Starts a={a} />
        </>
      );
      await run(<App a={1} />);
      await run(<App a={2} />);
    });
  });

  describe('what a tree can hold', () => {
    both('gives ids that differ and stay', async (run, log) => {
      const ids: string[] = [];
      const Row = () => {
        ids.push(useId());
        return null;
      };
      const app = () => (
        <>
          <Row />
          <Row />
        </>
      );
      await run(app());
      await run(app());
      log(ids.length, new Set(ids).size, ids[0] === ids[2]);
    });

    both('lists, nested ones, numbers and what draws nothing', async (run) => {
      const some = new Set([<View key="a" id="a" />, <View key="b" id="b" />]);
      await run(
        <View>
          {0}
          {''}
          {false}
          {true}
          {null}
          {undefined}
          {[1, [2, [3]], 'x']}
          {some}
          {12n}
        </View>,
      );
      await run(
        <View>
          {1}
          {'y'}
          {'then'}
          {[['z']]}
        </View>,
      );
    });

    both('changes the type at a place, with and without keys', async (run, log) => {
      const Says = ({ what }: { what: string }) => {
        // biome-ignore lint/correctness/useExhaustiveDependencies: it says what it started with
        useEffect(() => {
          log('on', what);
          return () => log('off', what);
        }, []);
        return what;
      };
      const Other = ({ what }: { what: string }) => <Says what={`other ${what}`} />;
      await run(
        <View>
          <Says what="a" />
          <Says key="k" what="b" />
        </View>,
      );
      await run(
        <View>
          <Other what="a" />
          <Says key="k" what="b" />
        </View>,
      );
      await run(
        <View>
          <Says key="k" what="b" />
          <Fragment key="f">
            <Says what="c" />
          </Fragment>
        </View>,
      );
      await run(
        <View>
          <Fragment key="f">
            <Says what="c" />
          </Fragment>
          <Says key="l" what="b" />
        </View>,
      );
    });

    both('hides a part, keeps its state, and shows it again', async (run, log) => {
      let add: () => void = () => {};
      const Row = () => {
        const [n, set] = useState(0);
        add = () => set((now) => now + 1);
        useLayoutEffect(() => {
          log('layout', n);
          return () => log('-layout', n);
        }, [n]);
        useEffect(() => {
          log('effect', n);
          return () => log('-effect', n);
        }, [n]);
        return <View>{n}</View>;
      };
      const App = ({ on }: { on: boolean }) => (
        <Activity mode={on ? 'visible' : 'hidden'}>
          <Row />
        </Activity>
      );
      await run(<App on />);
      await run(() => add());
      await run(<App on={false} />);
      await run(() => add());
      await run(<App on />);
    });

    both('rejects what is not a child', async (run, log) => {
      await run(
        <Boundary log={() => log('caught')}>
          <View>{'text'}</View>
        </Boundary>,
      );
      await run(
        <Boundary key="b" log={() => log('caught')}>
          <View>{{ a: 1 } as unknown as ReactNode}</View>
        </Boundary>,
      );
    });
  });
});
