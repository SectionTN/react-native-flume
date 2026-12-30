import {
  type ComponentType,
  createElement,
  memo,
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Row } from '../rows/prepared';
import { createSeparatorLinks, type SeparatorLinks } from '../separators';
import type { CellNode } from '../types';

// Random use of a list with nativeRows. After every step each row has to show what its component would, in a cell or in the React row
// the list draws, and to have the state it had.

vi.mock('react-native', () => ({
  Image: 'RCTImageView',
  Platform: { OS: 'android' },
  Pressable: ({ onPress, onPressIn, onPressOut, children }: Record<string, unknown>) =>
    createElement(
      'RCTView',
      { accessible: true, collapsable: false, onClick: onPress, onPressIn, onPressOut } as object,
      children as ReactNode,
    ),
  processColor: (color: unknown) => color,
  StyleSheet: { flatten: (style: unknown) => Object.assign({}, ...[style].flat(9)) },
  Text: 'RCTText',
  TouchableHighlight: () => null,
  TouchableOpacity: () => null,
  TouchableWithoutFeedback: () => null,
  View: 'RCTView',
}));
vi.mock('../store', () => ({ isDev: false }));

const { Pressable, Text, View } = await import('react-native');
const { canRunRows, nativeRows } = await import('../rows/NativeRows');
canRunRows();

type Item = { id: string; title: string; open: boolean; asks: boolean };
type Info = { item: Row<Item>; index: number; id?: string };
type Given = {
  data: Row<Item>[];
  extraData: unknown;
  getItemType: (row: Row<Item>) => string;
  nativeItem: (row: Row<Item>) => CellNode | undefined;
  renderItem: (info: { item: Row<Item>; index: number }) => ReactNode;
  onPress: (info: Info) => void;
  onPressIn: (info: Info) => void;
  onPressOut: (info: Info) => void;
  onFirstVisibleItemChanged: (info: { index: number; item: Row<Item>; key: string }) => void;
  giveLinks: (links: SeparatorLinks) => void;
  ref: Ref<unknown>;
};

let given: Given;
let view = { start: 0, end: 8 };
// How many React rows around the view the list has. All of them in a short one, whose rows must keep their state.
let around = Number.POSITIVE_INFINITY;

// As the list draws the row of a slot: again when its row, its place or the look is new.
type SlotProps = {
  row: Row<Item>;
  index: number;
  render: Given['renderItem'];
  look: unknown;
};
const Drawn = ({ row, index, render, look }: SlotProps) =>
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new look draws it again
  useMemo(() => render({ item: row, index }), [row, index, render, look]);
const Slot = memo(Drawn);
const List = nativeRows(((props: Given) => {
  given = props;
  const keys = useRef({ keys: [] as string[], index: new Map<string, number>() });
  useLayoutEffect(() => {
    const all = props.data.map((row) => row.key);
    keys.current = { keys: all, index: new Map(all.map((key, at) => [key, at])) };
  });
  useInsertionEffect(() => props.giveLinks(createSeparatorLinks(keys)), [props.giveLinks]);
  useImperativeHandle(props.ref, () => ({
    getState: () => view,
    getNativeScrollRef: () => null,
    getLayout: () => undefined,
  }));
  return props.data.map((row, index) =>
    props.getItemType(row).startsWith('native:') ||
    index < view.start - around ||
    index > view.end + around ? null : (
      <Slot
        key={row.key}
        row={row}
        index={index}
        render={props.renderItem}
        look={props.extraData}
      />
    ),
  );
}) as never) as ComponentType<Record<string, unknown>>;

// Mulberry32, so a seed gives the same run everywhere.
const randomOf = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

// The instances of each row that are there now.
const alive = new Map<string, Set<() => void>>();
const Post = ({ item, index, look }: { item: Item; index: number; look: number }) => {
  const [likes, setLikes] = useState(0);
  useLayoutEffect(() => {
    const like = () => setLikes((n) => n + 1);
    const all = alive.get(item.id) ?? new Set();
    alive.set(item.id, all.add(like));
    return () => void all.delete(like);
  }, [item.id]);
  // Some measure themselves when a finger comes, which takes a real view.
  const own = useRef<{ measure?: (done: () => void) => void }>(null);
  const asks = item.asks ? () => own.current?.measure?.(() => {}) : undefined;
  return (
    <View ref={own as never}>
      <Text>{`${item.title} ${index} ${look}`}</Text>
      <Pressable onPressIn={asks} onPress={() => setLikes(likes + 1)}>
        <Text>{`${likes} likes`}</Text>
      </Pressable>
      {item.open && createElement('RCTInput' as never, { onChange: () => {} })}
    </View>
  );
};

const wordsOf = (node: CellNode | undefined): string[] =>
  node === undefined
    ? []
    : [
        ...(typeof node.text === 'string' ? [node.text] : []),
        ...((node.children ?? []) as CellNode[]).flatMap(wordsOf),
      ];
const buttonOf = (node: CellNode): string | undefined =>
  node.type === 'pressable'
    ? node.id
    : (node.children as CellNode[] | undefined)?.map(buttonOf).find((id) => id !== undefined);

type Kind = { long?: boolean; lined?: boolean };
const Line = ({ leadingItem, trailingItem }: { leadingItem: Item; trailingItem?: Item }) => (
  <Text>{`${leadingItem.title} over ${trailingItem?.title}`}</Text>
);

function run(
  seed: number,
  steps: number,
  { long = false, lined = false }: Kind,
): string | undefined {
  const random = randomOf(seed);
  const pick = (count: number) => Math.floor(random() * count);
  let ids = 0;
  alive.clear();
  around = long ? 5 : Number.POSITIVE_INFINITY;
  const made = (): Item => {
    const id = `p${ids++}`;
    return { id, title: `Post ${id}`, open: pick(12) === 0, asks: pick(8) === 0 };
  };
  // In a short one every row stays near the view, so none loses its state.
  let data = Array.from({ length: long ? 300 + pick(500) : 12 + pick(70) }, made);
  let look = 0;
  view = { start: 0, end: Math.min(8, data.length - 1) };
  // What React keeps for each row, by its key.
  const likes = new Map(data.map((item) => [item.id, 0]));
  let held: Info | undefined;
  let render = ({ item, index }: { item: Item; index: number }) => (
    <Post item={item} index={index} look={look} />
  );
  const list = () => (
    <List
      data={data}
      extraData={look}
      renderItem={render}
      keyExtractor={(item: Item) => item.id}
      ItemSeparatorComponent={lined ? Line : undefined}
    />
  );
  let mounted: ReactTestRenderer | undefined;
  act(() => {
    mounted = create(list());
  });
  const root = () => (mounted as ReactTestRenderer).root;
  const idle = () => {
    for (let i = 0; i < 12; i++) act(() => void vi.runOnlyPendingTimers());
  };
  const update = () => act(() => (mounted as ReactTestRenderer).update(list()));
  const log: string[] = [`${data.length} rows`];

  const check = (): string | undefined => {
    if (given.data.length !== data.length) return `${given.data.length} rows of ${data.length}`;
    const slots = new Map<string, ReactTestInstance>();
    for (const slot of root().findAllByType(Drawn))
      slots.set((slot.props.row as Row<Item>).key, slot);
    for (const [index, item] of data.entries()) {
      const copies = alive.get(item.id)?.size ?? 0;
      if (copies > 1) return `row ${index} runs ${copies} times`;
      if (long && (index < view.start || index > view.end)) continue;
      const row = given.data[index] as Row<Item>;
      const cell = given.nativeItem(row);
      const native = given.getItemType(row).startsWith('native:');
      const words =
        native || cell !== undefined
          ? wordsOf(cell)
          : slots
              .get(item.id)
              ?.findAllByType('RCTText' as never)
              .map((text) => String(text.props.children));
      const known = long ? words?.[1] : `${likes.get(item.id)} likes`;
      const wanted = [`${item.title} ${index} ${look}`, `${known}`];
      // The list draws the separator of a row it draws.
      if (lined && cell !== undefined && index < data.length - 1)
        wanted.push(`${item.title} over ${data[index + 1]?.title}`);
      // One that needs its views waits for the finger on it.
      if (item.id === held?.item.key) continue;
      if (row.key !== item.id || String(words) !== String(wanted))
        return `row ${index} (${given.getItemType(row)}) says "${words}" in place of "${wanted}"`;
    }
    return undefined;
  };
  const steps_: [string, () => void][] = [
    [
      'scroll',
      () => {
        const far = long && pick(3) === 0;
        const to = far ? pick(data.length) : view.start + pick(41) - 20;
        const start = Math.max(0, Math.min(data.length - 9, to));
        view = { start, end: Math.min(data.length - 1, start + 8) };
        // The list has the React rows around its new place.
        if (long) update();
        const row = given.data[start];
        if (row)
          act(() => given.onFirstVisibleItemChanged({ index: start, item: row, key: row.key }));
      },
    ],
    [
      'press',
      () => {
        const index = view.start + pick(view.end - view.start + 1);
        const row = given.data[index];
        if (row === undefined) return;
        const cell = given.nativeItem(row);
        likes.set(row.key, (likes.get(row.key) ?? 0) + 1);
        const id = cell && buttonOf(cell);
        if (cell !== undefined) {
          const info = { item: row, index, id };
          act(() => given.onPressIn(info));
          act(() => given.onPress(info));
          act(() => given.onPressOut(info));
        } else {
          const slot = root()
            .findAllByType(Drawn)
            .find((each) => (each.props.row as Row<Item>).key === row.key);
          const [button] = slot?.findAll((each) => typeof each.props.onClick === 'function') ?? [];
          act(() => button?.props.onClick({}));
        }
      },
    ],
    [
      'state from outside',
      () => {
        const item = data[pick(data.length)];
        if (item === undefined) return;
        likes.set(item.id, (likes.get(item.id) ?? 0) + 1);
        act(() => {
          for (const like of alive.get(item.id) ?? []) like();
        });
      },
    ],
    [
      'hold',
      () => {
        const index = view.start;
        const row = given.data[index];
        const cell = row && given.nativeItem(row);
        if (row === undefined || cell === undefined) return;
        held = { item: row, index, id: buttonOf(cell) };
        act(() => given.onPressIn(held as Info));
      },
    ],
    [
      'let go',
      () => {
        if (held !== undefined) act(() => given.onPressOut(held as Info));
        held = undefined;
      },
    ],
    [
      'edit',
      () => {
        const at = pick(data.length);
        data = data.map((item, index) =>
          index === at ? { ...item, title: `${item.title}!` } : item,
        );
        update();
      },
    ],
    [
      'open or close',
      () => {
        const at = view.start + pick(9);
        data = data.map((item, index) => (index === at ? { ...item, open: !item.open } : item));
        update();
      },
    ],
    [
      'insert',
      () => {
        const added = Array.from({ length: 1 + pick(6) }, made);
        for (const item of added) likes.set(item.id, 0);
        const at = pick(3) === 0 ? 0 : pick(data.length + 1);
        data = [...data.slice(0, at), ...added, ...data.slice(at)];
        update();
      },
    ],
    [
      'remove',
      () => {
        const at = pick(data.length);
        const gone = data.slice(at, at + 1 + pick(5));
        if (gone.length >= data.length - 10) return;
        data = data.filter((item) => !gone.includes(item));
        view = { start: Math.min(view.start, Math.max(0, data.length - 9)), end: 0 };
        view.end = Math.min(data.length - 1, view.start + 8);
        update();
      },
    ],
    [
      'filter',
      () => {
        const kept = data.filter(() => pick(2) === 0);
        if (kept.length < 10) return;
        data = kept;
        view = { start: Math.min(view.start, data.length - 9), end: 0 };
        view.end = Math.min(data.length - 1, view.start + 8);
        update();
      },
    ],
    [
      'move',
      () => {
        const from = pick(data.length);
        const [item] = data.splice(from, 1);
        data = [...data];
        if (item) data.splice(pick(data.length + 1), 0, item);
        update();
      },
    ],
    [
      'another look',
      () => {
        look++;
        update();
      },
    ],
    [
      'an inline renderItem',
      () => {
        render = ({ item, index }) => <Post item={item} index={index} look={look} />;
        update();
      },
    ],
    ['nothing new', update],
  ];
  // The rows of the screen are there at once, the others once idle.
  idle();
  try {
    for (let step = 0; step < steps; step++) {
      const [name, call] = steps_[pick(steps_.length)] as (typeof steps_)[number];
      log.push(name);
      call();
      if (pick(3) > 0) {
        log.push('idle');
        idle();
      }
      const wrong = check();
      if (wrong !== undefined) return `seed ${seed}, step ${step}: ${wrong}\n${log.join(', ')}`;
    }
  } finally {
    act(() => (mounted as ReactTestRenderer).unmount());
    act(() => void vi.runOnlyPendingTimers());
  }
  return undefined;
}

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => void vi.useRealTimers());

describe('random use of native rows', () => {
  const seeds = Number(process.env.FLUME_SEEDS ?? 25);
  const from = Number(process.env.FLUME_FROM ?? 1);

  const all = (kind: Kind) => {
    for (let seed = from; seed < from + seeds; seed++) expect(run(seed, 30, kind)).toBeUndefined();
  };

  it('shows every row as its component draws it, with the state it has', () => all({}));

  it('shows the separator between the rows that are there now', () => all({ lined: true }));

  it('shows the rows in view of a long list after jumps', () => all({ long: true }));
});
