import {
  act,
  Component,
  type ComponentType,
  memo,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { __DEV__?: boolean }).__DEV__ = true;

// As React Native's setUpReactRefresh sets it up, before anything draws.
const runtime = await vi.importActual<{
  register: (type: unknown, id: string) => void;
  getFamilyByType: (type: unknown) => { current: unknown } | undefined;
  performReactRefresh: () => unknown;
}>('react-refresh/runtime');
const refresh = {
  getFamilyByType: runtime.getFamilyByType,
  performReactRefresh: () => runtime.performReactRefresh(),
};
(globalThis as Record<string, unknown>).__ReactRefresh = refresh;
const { ours, print } = await import('./twoReconcilers');

const save = async (id: string, type: unknown) => {
  runtime.register(type, id);
  await act(async () => void refresh.performReactRefresh());
};

describe('Fast Refresh in the rows', () => {
  const drawn = async (element: ReactNode) => {
    const tree = ours();
    await act(async () => tree.render(element));
    return () => print(tree.children);
  };

  it('draws the saved component with the state and the children it had', async () => {
    let add: () => void = () => {};
    const log: string[] = [];
    const Child = () => {
      const [kept] = useState('kept');
      return kept;
    };
    const First = ({ name }: { name: string }) => {
      const [n, set] = useState(0);
      add = () => set(n + 1);
      const said = useMemo(() => `old ${name}`, [name]);
      useEffect(() => {
        log.push('on');
        return () => void log.push('off');
      }, []);
      return (
        <>
          {said} {n} <Child />
        </>
      );
    };
    runtime.register(First, 'First');
    const show = await drawn(<First name="a" />);
    await act(async () => add());
    expect(show()).toBe('old a 1 kept');

    const Second = ({ name }: { name: string }) => {
      const [n, set] = useState(0);
      add = () => set(n + 1);
      const said = useMemo(() => `new ${name}`, [name]);
      useEffect(() => {
        log.push('on again');
        return () => void log.push('off again');
      }, []);
      return (
        <>
          {said} {n} <Child />
        </>
      );
    };
    await save('First', Second);
    expect(show()).toBe('new a 1 kept');
    expect(log).toEqual(['on', 'off', 'on again']);
    await act(async () => add());
    expect(show()).toBe('new a 2 kept');
  });

  it('starts a component over when its hooks are not the same', async () => {
    let add: () => void = () => {};
    const versions: Record<string, ComponentType> = {
      first: () => {
        const [n, set] = useState(0);
        add = () => set(n + 1);
        return `first ${n}`;
      },
      'another start': () => {
        const [n, set] = useState(10);
        add = () => set(n + 1);
        return `another start ${n}`;
      },
      'one more hook': () => {
        const [n, set] = useState(10);
        const [text] = useState('one more hook');
        add = () => set(n + 1);
        return `${text} ${n}`;
      },
      'one hook less': () => {
        const [n, set] = useState(10);
        add = () => set(n + 1);
        return `one hook less ${n}`;
      },
      'another hook': () => {
        const n = useMemo(() => 10, []);
        return `another hook ${n}`;
      },
    };
    const { first: First, ...later } = versions as Record<'first', ComponentType>;
    runtime.register(First, 'Row');
    const show = await drawn(<First />);
    for (const [name, type] of Object.entries(later)) {
      await act(async () => add());
      await save('Row', type);
      expect(show()).toBe(`${name} 10`);
    }
  });

  it('reaches a component in a memo, and starts a class over', async () => {
    const Inner = () => 'inner';
    const Kept = memo(Inner);
    runtime.register(Inner, 'Kept$memo');
    runtime.register(Kept, 'Kept');
    class Old extends Component {
      override state = { n: 1 };
      override render() {
        return `old ${this.state.n}`;
      }
    }
    runtime.register(Old, 'Class');
    const show = await drawn(
      <>
        <Kept /> <Old />
      </>,
    );
    expect(show()).toBe('inner old 1');
    const Changed = () => 'changed';
    runtime.register(Changed, 'Kept$memo');
    await save('Kept', memo(Changed));
    expect(show()).toBe('changed old 1');
    class New extends Component {
      override state = { n: 2 };
      override render() {
        return `new ${this.state.n}`;
      }
    }
    await save('Class', New);
    expect(show()).toBe('changed new 2');
  });

  it('keeps the state when the list draws with the new component first', async () => {
    let add: () => void = () => {};
    const make = (name: string) => () => {
      const [n, set] = useState(0);
      add = () => set(n + 1);
      return `${name} ${n}`;
    };
    const Old = make('old');
    runtime.register(Old, 'Two');
    const tree = ours();
    await act(async () => tree.render(<Old />));
    await act(async () => add());
    const New = make('new');
    runtime.register(New, 'Two');
    await act(async () => {
      const before = refresh.performReactRefresh;
      before();
      tree.render(<New />);
    });
    expect(print(tree.children)).toBe('new 1');
  });
});
