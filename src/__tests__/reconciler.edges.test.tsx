import {
  Activity,
  Component,
  createContext,
  memo,
  Suspense,
  startTransition,
  use,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useReducer,
  useState,
  useSyncExternalStore,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Boundary, both, View, wait } from './bothReconcilers';
import { ours, print } from './twoReconcilers';

const never = new Promise<string>(() => {});
const nothing = () => {};

// Rarer than the other cases, and each of them once came out differently.
describe('the reconciler of the rows at its edges, next to React', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(nothing);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('content that waits', () => {
    both('shows again when its own state no longer needs the data', async (run) => {
      let go: (tab: number) => void = nothing;
      const Row = () => {
        const [tab, set] = useState(0);
        go = set;
        return <View>{tab === 1 ? use(never) : `tab ${tab}`}</View>;
      };
      await run(
        <Suspense fallback="wait">
          <Row />
        </Suspense>,
      );
      await run(() => go(1));
      await run(() => go(2));
    });

    both('shows again when a context or a class no longer needs it', async (run) => {
      const Tab = createContext(0);
      let row: Class | undefined;
      const Reader = () => (useContext(Tab) === 1 ? use(never) : 'reader');
      class Class extends Component<object, { tab: number }> {
        override state = { tab: 0 };
        override render() {
          row = this;
          return this.state.tab === 1 ? use(never) : `class ${this.state.tab}`;
        }
      }
      const Middle = memo(() => (
        <>
          <Suspense fallback="wait">
            <Reader />
          </Suspense>
          <Suspense fallback="wait">
            <Class />
          </Suspense>
        </>
      ));
      for (const tab of [0, 1, 2]) {
        await run(
          <Tab value={tab}>
            <Middle />
          </Tab>,
        );
        await run(() => row?.setState({ tab }));
      }
    });

    for (const [name, Row] of [
      ['a promise made in the render', () => use(Promise.resolve('ready'))],
      ['an async component', (async () => 'ready') as unknown as () => string],
    ] as const)
      it(`ends with ${name}, and lets timers run`, async () => {
        const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
        scope.IS_REACT_ACT_ENVIRONMENT = false;
        const tree = ours();
        let renders = 0;
        const Counts = () => {
          renders++;
          return <Row />;
        };
        tree.render(
          <Suspense fallback="wait">
            <Counts />
          </Suspense>,
        );
        await wait(30);
        expect(print(tree.children, false)).toBe('ready');
        expect(renders).toBeLessThan(6);
      });

    both('does not end the effects beside a thenable that answers at once', async (run, log) => {
      // biome-ignore lint/suspicious/noThenProperty: one that is no promise
      const now = { then: (done: (value: string) => void) => done('now') };
      const Side = () => {
        useLayoutEffect(() => {
          log('on');
          return () => log('off');
        }, []);
        return 'side ';
      };
      const Row = ({ on }: { on: boolean }) => (on ? use(now as Promise<string>) : 'off');
      for (const on of [false, true])
        await run(
          <Suspense fallback="wait">
            <Side />
            <Row on={on} />
          </Suspense>,
        );
    });

    both('shows an Activity again with what changed while it was hidden', async (run) => {
      const Ink = createContext('old');
      let set: (n: number) => void = nothing;
      const Leaf = memo(() => {
        const [n, change] = useState(0);
        set = change;
        return `${useContext(Ink)}${n}`;
      });
      const App = ({ on, ink }: { on: boolean; ink: string }) => (
        <Ink value={ink}>
          <Activity mode={on ? 'visible' : 'hidden'}>
            <Leaf />
          </Activity>
        </Ink>
      );
      await run(<App on ink="old" />);
      await run(<App on={false} ink="old" />);
      await run(() => set(5));
      await run(<App on ink="new" />);
    });
  });

  describe('hooks', () => {
    both('run a memo and a callback without a list each time', async (run) => {
      const Row = ({ a }: { a: number }) => {
        // biome-ignore lint/correctness/useExhaustiveDependencies: there is no list
        const times = useMemo(() => a * 10, undefined as never);
        // biome-ignore lint/correctness/useExhaustiveDependencies: there is no list
        const call = useCallback(() => a, undefined as never);
        return `${a}:${times}:${call()}`;
      };
      await run(<Row a={1} />);
      await run(<Row a={2} />);
    });

    both('ask the reducer of the next render', async (run) => {
      let send: (by: number) => void = nothing;
      let enable: (on: boolean) => void = nothing;
      const Row = ({ on }: { on: boolean }) => {
        const [n, add] = useReducer((now: number, by: number) => (on ? now + by : now), 0);
        send = add;
        return n;
      };
      const App = () => {
        const [on, set] = useState(false);
        enable = set;
        return <Row on={on} />;
      };
      await run(<App />);
      await run(() => {
        send(1);
        enable(true);
      });
    });

    both('see a store that changes while they subscribe', async (run) => {
      let value = 'cold';
      const subscribe = () => {
        value = 'live';
        return nothing;
      };
      const Row = () => useSyncExternalStore(subscribe, () => value);
      await run(<Row />);
      await run(<Row />);
    });

    both(
      'give a store that never settles to the boundary, and leave the next row',
      async (run, log) => {
        const subscribe = () => nothing;
        const Bad = () => typeof useSyncExternalStore(subscribe, () => ({}));
        const Good = ({ x }: { x: number }) => {
          useLayoutEffect(() => log('layout', x), [x]);
          useEffect(() => log('effect', x), [x]);
          return `good ${x}`;
        };
        for (const x of [1, 2])
          await run(
            <>
              <Boundary log={() => log('caught')}>
                <Bad />
              </Boundary>
              <Good x={x} />
            </>,
          );
      },
    );
  });

  describe('actions', () => {
    both(
      'show what one set when another starts right after it',
      async (run) => {
        let set: (n: number) => void = nothing;
        const Row = () => {
          const [n, change] = useState(0);
          set = change;
          return n;
        };
        await run(<Row />);
        await run(async () => {
          let first: Promise<void> | undefined;
          startTransition(() => {
            first = (async () => {
              set(1);
              await wait(1);
            })();
            return first;
          });
          await first;
          startTransition(async () => {
            await wait(5);
          });
          await wait(20);
        });
        await run(<Row />);
      },
      false,
    );

    both('run the later updates of a class once more after them', async (run) => {
      let row: Row | undefined;
      class Row extends Component<object, { n: number }> {
        override state = { n: 0 };
        override render() {
          row = this;
          return this.state.n;
        }
      }
      await run(<Row />);
      await run(async () => {
        startTransition(async () => {
          row?.setState(({ n }) => ({ n: n + 1 }));
          await wait(5);
        });
        row?.setState({ n: 10 });
        await wait(15);
      });
    });

    both(
      'keep an optimistic value that is set after an await',
      async (run) => {
        let like: () => void = nothing;
        const Row = () => {
          const [likes, set] = useState(1);
          const [seen, suppose] = useOptimistic(likes);
          like = () =>
            startTransition(async () => {
              await wait(1);
              suppose(2);
              await wait(60);
              startTransition(() => set(3));
            });
          return seen;
        };
        await run(<Row />);
        await run(() => like());
        await run(() => wait(80));
      },
      false,
    );
  });

  describe('a pass that fails', () => {
    class Sub extends Component<{ id: number; log: (...said: unknown[]) => void }> {
      override componentDidMount() {
        this.props.log('subscribe', this.props.id);
      }
      override componentDidUpdate(before: { id: number }) {
        this.props.log('move', before.id, this.props.id);
      }
      override componentWillUnmount() {
        this.props.log('unsubscribe', this.props.id);
      }
      override render() {
        return null;
      }
    }

    both('unmounts a class with the props it was told of', async (run, log) => {
      const Bad = ({ id }: { id: number }) => {
        if (id === 2) throw new Error('two');
        return null;
      };
      for (const id of [1, 2])
        await run(
          <Boundary>
            <Sub id={id} log={log} />
            <Bad id={id} />
          </Boundary>,
        );
    });

    both('hides a class with the props it was told of', async (run, log) => {
      let give: (value: string) => void = nothing;
      const data = new Promise<string>((done) => {
        give = done;
      });
      const Data = ({ id }: { id: number }) => (id === 2 ? use(data) : 'one');
      for (const id of [1, 2])
        await run(
          <Suspense fallback="wait">
            <Sub id={id} log={log} />
            <Data id={id} />
          </Suspense>,
        );
      await run(() => give('two'));
    });

    both('takes a view away from the ref that has it', async (run, log) => {
      const refOf = (name: string) => (view: unknown) => log(name, view !== null);
      const old = refOf('old');
      const fresh = refOf('fresh');
      const Bad = ({ on }: { on: boolean }) => {
        if (on) throw new Error('on');
        return null;
      };
      for (const on of [false, true])
        await run(
          <Boundary>
            <View ref={on ? fresh : old} />
            <Bad on={on} />
          </Boundary>,
        );
    });

    both('tells a boundary the state it had before', async (run, log) => {
      let fail: () => void = nothing;
      class Catches extends Boundary {
        override componentDidUpdate(_: object, before: { error: unknown }) {
          log('had', before.error !== null, 'has', this.state.error !== null);
        }
      }
      const Row = () => {
        const [bad, set] = useState(false);
        fail = () => set(true);
        if (bad) throw new Error('bad');
        return 'fine';
      };
      await run(
        <Catches>
          <Row />
        </Catches>,
      );
      await run(() => fail());
    });

    for (const effect of [useLayoutEffect, useEffect])
      it(`gives up on a fallback that fails in ${effect.name}, and keeps the other rows`, async () => {
        const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
        scope.IS_REACT_ACT_ENVIRONMENT = false;
        const tree = ours();
        let runs = 0;
        const Bad = () => {
          effect(() => {
            runs++;
            throw new Error('fallback');
          });
          return 'bad';
        };
        class Fails extends Boundary {
          override render() {
            return this.state.error === null ? this.props.children : <Bad />;
          }
        }
        const Row = () => {
          throw new Error('row');
        };
        tree.render(
          <>
            <Boundary>
              <Fails>
                <Row />
              </Fails>
            </Boundary>
            <View>next</View>
          </>,
        );
        await wait(200);
        const after = runs;
        await wait(30);
        expect(runs).toBe(after);
        expect(runs).toBeLessThan(60);
        expect(print(tree.children)).toMatch(/^failed: Maximum update depth.*<view>next<\/>$/);
        expect(tree.errors).toEqual([]);
      });
  });

  both('knows a child alone by its key, wherever it was', async (run) => {
    let set: (n: number) => void = nothing;
    const Leaf = () => {
      const [n, change] = useState(0);
      set = change;
      return n;
    };
    await run(
      <View>
        {null}
        <Leaf />
      </View>,
    );
    await run(() => set(5));
    await run(
      <View>
        <Leaf />
      </View>,
    );
  });

  it('holds nothing of a row that is gone', async () => {
    const { setFlagsFromString } = await import('node:v8');
    const { runInNewContext } = await import('node:vm');
    setFlagsFromString('--expose_gc');
    const collect = runInNewContext('gc') as () => void;
    const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    scope.IS_REACT_ACT_ENVIRONMENT = false;
    const tree = ours();
    const states: WeakRef<object>[] = [];
    // An app can keep any of them for ever.
    const setters: unknown[] = [];
    const Row = () => {
      const [state] = useState(() => {
        const made = { made: true };
        states.push(new WeakRef(made));
        return made;
      });
      const [, set] = useState(0);
      setters.push(set);
      useEffect(() => nothing);
      return <View>{String(state.made)}</View>;
    };
    for (let at = 0; at < 50; at++) {
      tree.render([0, 1, 2].map((n) => <Row key={at + n} />));
      await wait(1);
    }
    await wait(5);
    collect();
    expect(states.length).toBeGreaterThan(50);
    expect(states.filter((state) => state.deref() !== undefined).length).toBeLessThan(8);
    expect(setters.length).toBeGreaterThan(50);
  });
});
