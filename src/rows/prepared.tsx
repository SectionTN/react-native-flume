import {
  Activity,
  Component,
  type ComponentType,
  type Context,
  createElement,
  memo,
  type ReactNode,
  Suspense,
} from 'react';
import { Platform, StyleSheet, type ViewStyle } from 'react-native';
import { defaultKey, type KeyExtractor, type TypeExtractor } from '../data';
import { isDev } from '../dev';
import { FIRST_ROWS, rowsToFill } from '../opening';
import {
  createSeparatorLinks,
  type SeparatorLinks,
  type SeparatorOf,
  separatorAfter,
  useSeparators,
} from '../separators';
import type { CellNode } from '../types';
import { layoutsOf, lengthsOf, type Room, type RowSize, tellLayout, tellLines } from './layouts';
import {
  animatedOf,
  FAILED,
  type HostNode,
  LINE,
  ROW,
  type RowRoot,
  type TextNode,
} from './renderer';
import { type Built, type Followed, hearsLoads, NeedsViews, sameValue, treeOf } from './tree';

// The rows around the view, run by React in a renderer that makes no views, and the table of rows native gets of them.

export type Row<T> = {
  key: string;
  item: T;
  index: number;
  // The app's type, and the one native gets.
  kind: string;
  type: string;
  // A key an earlier row has too. Native can tell the two apart, the renderer cannot.
  twin?: boolean;
  built?: Built;
  // The nodes of a row that was a cell and holds state a new React row would not have, and the cell it was.
  nodes?: HostNode;
  was?: Built;
};
export type AnyContext = Context<unknown>;
export type Render = (info: object) => ReactNode;

export const NATIVE = 'native:';
// Rows on each side of the view that React keeps rendered, as many as FlatList's ten screens hold.
const AHEAD = 100;
// Rows rendered before the first frame when native cannot tell how long they are, and with each later step while idle.
const AT_ONCE = 14;
const STEP = 20;
// How far the list scrolls before the rendered rows move with it.
const MOVED = 25;
// How far from the view a row that React has shown turns native, so nobody sees it change.
const FAR = 24;
// Cells on each side of the rows React runs that stay ready for a jump back to them.
const KEEP = 500;
// Rows next to the ones in view that native can show already.
const NEXT = 4;
// Rows of one type to try before the type is left to React.
const TRIES = 3;
// How often a row can answer its layout with another one at once. Past that it goes on once native shows it.
const ROUNDS = 5;
// Prepared rows go to native in one update, unless the view is this close to the last ones it has.
const CLOSE = 30;

// The rows as React rows. One that says the same as before is the same object, and so is the array.
export function rowsOf<T>(
  data: ArrayLike<T>,
  keyExtractor: KeyExtractor<T> | null | undefined,
  getItemType: TypeExtractor<T> | null | undefined,
  before: readonly Row<T>[],
): readonly Row<T>[] {
  const keyOf = keyExtractor ?? defaultKey;
  const kindOf = (item: T, index: number) => String(getItemType?.(item, index) ?? 'default');
  const says = (old: Row<T> | undefined, item: T, index: number) =>
    old !== undefined &&
    old.item === item &&
    old.key === String(keyOf(item, index)) &&
    old.kind === kindOf(item, index);
  // An inline keyExtractor or getItemType is new on every render and mostly says the same.
  let index = 0;
  while (index < data.length && says(before[index], data[index] as T, index)) index++;
  if (index === data.length && index === before.length) return before;
  const seen = new Set<string>();
  return Array.from(data, (item, at): Row<T> => {
    const key = String(keyOf(item, at));
    const twin = seen.has(key);
    seen.add(key);
    const old = before[at];
    if (says(old, item, at) && old?.twin === twin) return old;
    const kind = kindOf(item, at);
    return { key, item, index: at, kind, type: kind, twin };
  });
}

// A cell without the nodes behind it.
const EMPTY: Omit<Built, 'tree' | 'measures'> = {
  node: null,
  heard: new Map(),
  followed: new Map(),
};
const WAITS = createElement(FAILED, { why: 'its component waits for data' });

// A row whose component throws has no nodes, and shows its error where the list draws it with React.
class Boundary extends Component<{ children: ReactNode }, { why: string | null }> {
  override state = { why: null as string | null };

  static getDerivedStateFromError(error: unknown): { why: string } {
    return { why: `its component threw "${error instanceof Error ? error.message : error}"` };
  }

  override render(): ReactNode {
    const { why } = this.state;
    return why === null ? this.props.children : createElement(FAILED, { why });
  }
}

// What every row reads and no row gets as a prop: a development build of React compares props in depth, and data is long.
export type Shared = { data: unknown; extraData: unknown; render: Render; links: SeparatorLinks };
type RowProps = { row: Row<unknown>; look: number; shared: Shared };
// The separator after the row, null where none is drawn, and where it goes.
type LineProps = { separator: SeparatorOf | null; trailing: unknown; lines: Lines | null };
// The separators of a list, and on which side of their row they are.
export type Lines = { separator: SeparatorOf; inverted: boolean; horizontal: boolean };

// Apart from the separator, so a row that only gains or loses its separator does not render again.
const Drawn = memo(({ row, shared }: RowProps): ReactNode => {
  const separators = useSeparators(shared.links, row.key);
  return shared.render({
    item: row.item,
    index: row.index,
    type: row.kind,
    target: 'Cell',
    data: shared.data,
    extraData: shared.extraData,
    separators,
  });
});

// Rendered again for the reasons a React row of the list is: its item, its place, or a new look. New data alone is none.
// One that waits for data waits alone.
const RenderedRow = memo(({ separator, trailing, lines, ...props }: RowProps & LineProps) => {
  const { row, shared } = props;
  const guarded = (key: string, content: ReactNode) => (
    <Boundary key={key}>
      <Suspense fallback={WAITS}>{content}</Suspense>
    </Boundary>
  );
  const parts = [guarded('row', <Drawn {...props} />)];
  if (separator !== null) {
    const { key, item } = row;
    const line = separatorAfter(separator, {
      itemKey: key,
      links: shared.links,
      leadingItem: item,
      trailingItem: trailing,
    });
    parts.push(createElement(LINE, { key: 'separator' }, guarded('separator', line)));
  }
  if (lines?.inverted) parts.reverse();
  return createElement(ROW, { row, beside: lines?.horizontal === true }, parts);
});

// On Android a cell decodes a photo that nobody listens to at the size of its style and shows it without a fade. An Image that asks for the same finds it in the
// memory, so it does not go blank when React takes over its row.
function asInCell(node: HostNode): HostNode['props'] {
  if (Platform.OS !== 'android' || node.type !== 'RCTImageView') return {};
  const { width, height } = (StyleSheet.flatten(node.props.style as never) ?? {}) as ViewStyle;
  const sized = typeof width === 'number' && typeof height === 'number' && !hearsLoads(node.props);
  const { resizeMethod = sized ? 'resize' : undefined, fadeDuration = 0 } = node.props;
  return { resizeMethod, fadeDuration };
}

// The views of a row from its nodes, so the state stays in the renderer that has it.
export function Mirror({ node }: { node: HostNode }): ReactNode {
  const drawn = (child: HostNode | TextNode): ReactNode => {
    if (child.hidden === true) return null;
    if ('text' in child) return child.text;
    const ref = child.mounted;
    // On the same animated values, so an animation goes on where the cell left it.
    const animated = animatedOf(child);
    if (animated !== undefined) {
      const { children: _own, ...props } = animated.memoizedProps ?? {};
      const type = animated.type as ComponentType<object>;
      return createElement(
        type,
        { ...props, key: child.id, ref } as object,
        ...child.children.map(drawn),
      );
    }
    const { children: _elements, ...given } = child.props;
    const props = { ...given, ...asInCell(child) };
    return createElement(
      child.type,
      { ...props, key: child.id, ref },
      ...child.children.map(drawn),
    );
  };
  // The list draws the separator of a React row itself.
  return node.children.filter((child) => 'text' in child || child.type !== LINE).map(drawn);
}

// Whether a component of the row threw or waits. React has no view for that.
const hasFailed = (node: HostNode): boolean =>
  node.children.some(
    (child) =>
      'type' in child && (child.type === FAILED || (child.type === LINE && hasFailed(child))),
  );

const differs = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length !== b.length || a.some((value, at) => !Object.is(value, b[at]));

// What the rows are drawn from. Each value of values is the one of the context at the same place.
export type Inputs<T> = {
  plain: readonly Row<T>[];
  render: Render;
  extraData: unknown;
  values: readonly unknown[];
  lines: Lines | null;
  // The first row that has no separator.
  lastLine: number;
};
// What native gets: the prepared rows as cells, the others as React rows, and what they were drawn from.
export type Shown<T> = { table: readonly Row<T>[]; from: Inputs<T> };

export const drawnFrom = <T,>(shown: Shown<T>, now: Inputs<T>) =>
  shown.from.plain === now.plain &&
  shown.from.render === now.render &&
  Object.is(shown.from.extraData, now.extraData) &&
  shown.from.lines === now.lines &&
  shown.from.lastLine === now.lastLine &&
  !differs(shown.from.values, now.values);

export class Prepared<T> {
  readonly shared: Shared = {
    data: undefined,
    extraData: undefined,
    render: () => null,
    links: createSeparatorLinks({ current: { keys: [], index: new Map() } }),
  };
  // The size native lays a row out at, once it has laid out one like it.
  sizeAt: (index: number) => RowSize | undefined = () => undefined;
  // Where the first rows go. Undefined when nobody can tell before native has them.
  room: () => Room | undefined = () => undefined;
  // How many rows were ready for the first frame.
  opened: number | undefined;
  private shown: Shown<T> | undefined;
  private readonly root: RowRoot;
  private readonly changed = new Set<HostNode>();
  private rendering = false;
  // By key: the rows as native has them, and the ones a cell cannot show.
  private readonly rows = new Map<string, Row<T>>();
  private readonly refused = new Set<string>();
  // By type: how many rows a cell could not show, while it has shown none.
  private readonly misses = new Map<string, number>();
  // The places of rows the view showed as React rows, which stay so while they are near it.
  private readonly inView = new Map<string, number>();
  // The rows React runs, the ones native has of them, and the first row in view.
  private from = 0;
  private to = AT_ONCE;
  private sent: readonly [number, number] = [0, 0];
  private first = 0;
  private last = 0;
  // On its way to the rows it should have around the view.
  private extending = false;
  // The table lacks what the renderer has.
  private behind = false;
  private inputs: Inputs<T> | undefined;
  private plain: readonly Row<T>[] = [];
  private looks = 0;
  private elements: ReactNode[] = [];
  // The types whose rows need their views when a finger comes, as a press of one has shown.
  private readonly touchy = new Set<string>();
  // The row a finger is on, and its nodes once they need views.
  private held: string | undefined;
  // Only onPressIn has run for the finger.
  private began = false;
  private late: HostNode | undefined;
  private stopped = false;
  private returning = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  // show gives the list what native gets next.
  constructor(
    createRoot: (onChange: (rows: HostNode[]) => void) => RowRoot,
    private readonly contexts: readonly AnyContext[],
    private readonly show: (shown: Shown<T>) => void,
  ) {
    this.root = createRoot((rows) => {
      if (this.stopped) return;
      for (const row of rows) this.changed.add(row);
      if (this.rendering) return;
      this.take();
      if (this.behind) this.publish();
    });
  }

  // The list is there, or back.
  start(): void {
    clearTimeout(this.timer);
    if (!this.stopped) return;
    this.stopped = false;
    this.returning = true;
  }

  // The list went away, for good or as a hidden Activity. StrictMode takes it away for no time at all.
  stop(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(this.pause, 0);
  }

  // Ends the effects of the rows and keeps their state. Without effects nothing holds on to them.
  private pause = () => {
    this.stopped = true;
    this.render();
    this.changed.clear();
  };

  // Runs the rows for what the list was committed with. Never in a render, which React can throw away or run twice.
  follow(inputs: Inputs<T>): void {
    const before = this.inputs;
    const newData = inputs.plain !== before?.plain;
    const newLook =
      inputs.render !== before?.render || !Object.is(inputs.extraData, before.extraData);
    const newValues = before === undefined || differs(inputs.values, before.values);
    const newLines = inputs.lines !== (before?.lines ?? null);
    const lastLine = before?.lastLine ?? 0;
    const newLast = inputs.lines !== null && inputs.lastLine !== lastLine;
    if (!newData && !newLook && !newValues && !newLines && !newLast && !this.returning) return;
    this.returning = false;
    this.inputs = inputs;
    if (newData) this.move(inputs.plain, inputs.lines !== null);
    if (newLook) this.looks++;
    if (newLook || newValues || newLines || newLast) {
      // By their keys, as a row React runs has its old place until the table is made.
      const running = new Set(this.plain.slice(this.from, this.to).map((row) => row.key));
      const every = newLook || newValues || newLines;
      // Only the rows that gained or lost their separator.
      const first = every ? 0 : Math.min(lastLine, inputs.lastLine);
      // The rows React no longer runs have the old look.
      for (const { key, index } of this.rows.values())
        if (index >= first && !running.has(key)) this.rows.delete(key);
    }
    if (this.sent[1] === 0) this.open();
    else this.draw(this.from, this.to);
    this.publish();
  }

  // Runs the rows of the first screen: a few, then as many as it needs by the lengths of those.
  private open(): void {
    const room = this.room();
    this.opened = undefined;
    if (room === undefined) {
      this.draw(this.from, this.to);
      return;
    }
    for (let rows = FIRST_ROWS * room.columns; ; ) {
      const { start, count } = room.rowsOf(rows);
      this.draw(start, start + count);
      const ran = this.to - this.from;
      const lengths = this.lengths(room);
      const enough =
        lengths &&
        rowsToFill(lengths, room.length, room.columns, room.opening, this.from, this.plain.length);
      // The list makes its own guess when React has to draw one of them.
      this.opened = enough == null ? undefined : rows;
      if ((enough ?? AT_ONCE) <= ran || ran >= this.plain.length) return;
      rows = Math.max(rows + 1, enough ?? AT_ONCE);
    }
  }

  // Null while one of the rows is not a cell.
  private lengths(room: Room): number[] | null {
    const trees: CellNode[] = [];
    for (const { key } of this.plain.slice(this.from, this.to)) {
      const built = this.rows.get(key)?.built;
      if (built === undefined) return null;
      trees.push(built.tree);
    }
    return trees.length === 0 ? null : lengthsOf(trees, room);
  }

  // A step towards the rows it should have around the view, while idle. True when there is another one to take.
  step(view: { start: number; end: number }): boolean {
    // Native tells the first row in view once it has one.
    if (this.stopped || this.shown === undefined || view.end < 0) return false;
    const { start: first, end: last } = view;
    const { table } = this.shown;
    this.first = first;
    this.last = last;
    for (const [key, row] of this.rows) {
      // Where nobody sees it, and with the state it has.
      if (!this.touchy.has(row.kind) || row.built === undefined) continue;
      const { built } = row;
      if (built.node === null || (row.index >= first - NEXT && row.index <= last + NEXT)) continue;
      this.rows.set(key, {
        ...row,
        type: row.kind,
        built: undefined,
        nodes: built.node,
        was: built,
      });
      this.behind = true;
    }
    if (this.behind && !this.extending) this.publish();
    for (const [key, at] of this.inView) {
      if (at < first - FAR || at > last + FAR) this.inView.delete(key);
    }
    for (let index = first; index <= last && index < table.length; index++) {
      const row = table[index] as Row<T>;
      if (row.built === undefined && row.nodes === undefined) this.inView.set(row.key, index);
    }
    const from = Math.max(0, first - AHEAD);
    const to = Math.min(this.plain.length, last + AHEAD);
    const there = from === this.from && to === this.to;
    // The first and the last row of the data are never too few to go on for.
    const near = (now: number, wanted: number, end: number) =>
      now === wanted || (wanted !== end && Math.abs(wanted - now) < MOVED);
    const close = near(this.from, from, 0) && near(this.to, to, this.plain.length);
    if (there || (close && !this.extending)) {
      this.extending = false;
      return false;
    }
    this.extending = true;
    const next = (now: number, wanted: number) =>
      now < wanted ? Math.min(wanted, now + STEP) : Math.max(wanted, now - STEP);
    const away = first > this.to || last < this.from;
    const [low, high] = away ? [first, last + 1] : [this.from, this.to];
    // A side with too many rows drops them at once.
    this.draw(low < from ? from : next(low, from), high > to ? to : next(high, to));
    this.behind = true;
    const [sentFrom, sentTo] = this.sent;
    const done = this.from === from && this.to === to;
    const needed =
      (this.from < sentFrom && first - sentFrom < CLOSE) ||
      (this.to > sentTo && sentTo - last < CLOSE);
    if (done || away || needed) this.publish();
    return true;
  }

  // The row native has at a place.
  rowAt(index: number): Row<T> | undefined {
    return this.shown?.table[index];
  }

  // The node native tells something of, such as a press.
  nodeOf(key: string, id: string): HostNode | undefined {
    return this.builtOf(key)?.heard.get(id);
  }

  followed(key: string, id: string): Followed | undefined {
    return this.builtOf(key)?.followed.get(id);
  }

  // A touch that began in a cell ends in it, also when React has the row by then.
  private builtOf(key: string): Built | undefined {
    const row = this.rows.get(key);
    return row?.built ?? row?.was;
  }

  // A finger is on the row. It stays the cell it is until the finger lets go, or native would take the touch away with it.
  hold(key: string): void {
    this.letGo();
    this.held = key;
    this.began = true;
  }

  // Before the next handler of a touch runs. What onPressIn asked of a view came too late for this finger, but not for the next. A later
  // handler can wait for its answer.
  learn(): void {
    if (this.began && this.late !== undefined) {
      this.touchy.add((this.late.props.row as Row<T>).kind);
    }
    this.began = false;
  }

  // True when the row had to wait for that, and is a React row now.
  letGo(): boolean {
    this.held = undefined;
    const node = this.late;
    this.late = undefined;
    if (node === undefined || this.stopped) return false;
    this.changed.add(node);
    this.take();
    if (this.behind) this.publish();
    return true;
  }

  private runs(index: number): boolean {
    return index >= this.from && index < this.to;
  }

  // Takes new data. The rows React runs stay the ones around the view, wherever the data put them.
  private move(plain: readonly Row<T>[], lined: boolean): void {
    const places = new Map<string, number>();
    for (const row of plain) if (row.twin !== true) places.set(row.key, row.index);
    // How far the first row in view moved, and where the rows React runs are now.
    let shift: number | undefined;
    // Of the last row above it, for when nothing from there on is left.
    let above = 0;
    let low = plain.length;
    let high = -1;
    for (let index = this.from; index < this.to; index++) {
      const now = places.get(this.plain[index]?.key ?? '');
      if (now === undefined) continue;
      if (index >= this.first) shift ??= now - index;
      else above = now - index;
      low = Math.min(low, now);
      high = Math.max(high, now);
    }
    shift ??= above;
    const before = this.plain;
    this.plain = plain;
    this.first = Math.max(0, this.first + shift);
    this.last = Math.max(this.first, this.last + shift);
    // A few rows more or less only widen it, as they can come from anywhere near. The ones that went further keep their state too.
    const few = Math.abs(shift) <= STEP;
    const from = Math.max(this.first - AHEAD, Math.min(few ? this.from : this.from + shift, low));
    const to = Math.min(this.last + AHEAD, Math.max(few ? this.to : this.to + shift, high + 1));
    this.from = Math.min(Math.max(0, from), Math.max(0, plain.length - 1));
    this.to = Math.min(plain.length, Math.max(to, this.from + AT_ONCE));
    for (const [key, row] of this.rows) {
      const index = places.get(key);
      // A separator shows the row after it too.
      const old =
        index !== row.index ||
        plain[index]?.item !== row.item ||
        (lined && plain[index + 1]?.item !== before[index + 1]?.item);
      // React draws the ones it runs again. Another cell shows only the item and the place it was drawn for.
      if (index === undefined || (old && !this.runs(index))) this.rows.delete(key);
    }
    for (const key of this.refused) if (!places.has(key)) this.refused.delete(key);
    for (const key of this.inView.keys()) {
      const at = places.get(key);
      if (at === undefined) this.inView.delete(key);
      else this.inView.set(key, at);
    }
  }

  // Renders the rows from..to now, and takes the trees of the ones that changed.
  private draw(from: number, to: number): void {
    this.from = Math.max(0, from);
    this.to = Math.min(this.plain.length, to);
    const { lines, lastLine } = this.inputs ?? { lines: null, lastLine: 0 };
    const elements: ReactNode[] = [];
    for (let index = this.from; index < this.to; index++) {
      const row = this.plain[index] as Row<T>;
      const { key, kind, twin } = row;
      if (twin === true || this.inView.has(key) || this.refused.has(key)) continue;
      if ((this.misses.get(kind) ?? 0) >= TRIES) continue;
      if (this.touchy.has(kind) && !this.rows.has(key)) continue;
      const lined = lines !== null && index < lastLine;
      elements.push(
        <RenderedRow
          key={key}
          row={row}
          look={this.looks}
          shared={this.shared}
          separator={lined ? lines.separator : null}
          trailing={lined ? this.plain[index + 1]?.item : undefined}
          lines={lines}
        />,
      );
    }
    this.elements = elements;
    this.render();
    this.take();
  }

  private render(): void {
    const { contexts } = this;
    const values = this.inputs?.values ?? [];
    // An effect of a row can bring the list here again.
    const inside = this.rendering;
    this.rendering = true;
    try {
      this.root.render(
        <Activity mode={this.stopped ? 'hidden' : 'visible'}>{this.elements}</Activity>,
        contexts,
        values,
      );
    } finally {
      this.rendering = inside;
    }
  }

  private take(): void {
    let measured = this.collect();
    // What a row draws for its layout can give it another one.
    for (let round = 0; measured.length > 0 && round < ROUNDS; round++) {
      if (!this.tellLayouts(measured)) return;
      measured = this.collect();
    }
  }

  // Tells rows the layout they listen to before native shows them. True when one of them heard something new.
  private tellLayouts(nodes: HostNode[]): boolean {
    const trees: CellNode[] = [];
    const sizes: RowSize[] = [];
    const rows: Built[] = [];
    for (const node of nodes) {
      const { key, index } = node.props.row as Row<T>;
      const built = this.rows.get(key)?.built;
      const size = this.sizeAt(index);
      // Before the first layout of the list, native tells it once the row is there.
      if (built === undefined || size === undefined) continue;
      trees.push(built.tree);
      sizes.push(size);
      rows.push(built);
    }
    const layouts = trees.length > 0 ? layoutsOf(trees, sizes) : null;
    if (layouts === null) return false;
    const inside = this.rendering;
    this.rendering = true;
    let news = false;
    try {
      layouts.forEach((row, at) => {
        for (const [id, lines] of row.texts) {
          const node = rows[at]?.heard.get(id);
          if (node !== undefined && tellLines(node, lines, 'ahead')) news = true;
        }
        for (const [id, frame] of row.layouts) {
          const node = rows[at]?.heard.get(id);
          if (node !== undefined && tellLayout(node, frame, 'ahead')) news = true;
        }
      });
      if (news) this.root.flush();
    } finally {
      this.rendering = inside;
    }
    return news;
  }

  // Makes the trees of the rows that changed, and gives the ones that listen to their layout.
  private collect(): HostNode[] {
    const measured: HostNode[] = [];
    let refuses = false;
    for (const node of this.changed) {
      const { key, kind } = node.props.row as Row<T>;
      if (!this.root.rows.has(node)) continue;
      const before = this.rows.get(key);
      // The place in the table comes with publish.
      const row = { key, kind, item: undefined as T, index: -1, type: '' };
      try {
        if (before?.nodes !== undefined && this.touchy.has(kind) && !hasFailed(node)) {
          this.rows.set(key, { ...row, nodes: node, was: before.was });
          this.behind = true;
          continue;
        }
        const built = treeOf(node);
        if (built.measures) measured.push(node);
        if (before?.built !== undefined && sameValue(before.built.tree, built.tree)) {
          // Only its handlers are new, which a press finds through the nodes.
          before.built.heard = built.heard;
          before.built.followed = built.followed;
          continue;
        }
        this.rows.set(key, { ...row, built });
        this.misses.set(kind, Number.NEGATIVE_INFINITY);
      } catch (error) {
        if (!(error instanceof NeedsViews)) throw error;
        if (key === this.held && before?.built !== undefined && !error.failed) {
          this.late = node;
          continue;
        }
        tell(error.why);
        if (before !== undefined && !error.failed)
          this.rows.set(key, { ...row, nodes: node, was: before.built ?? before.was });
        else {
          this.rows.delete(key);
          this.refused.add(key);
          refuses = true;
          this.misses.set(kind, (this.misses.get(kind) ?? 0) + 1);
        }
      }
      this.behind = true;
    }
    this.changed.clear();
    // React draws them in the list from now on, so they end here at once.
    if (refuses) this.draw(this.from, this.to);
    return measured;
  }

  // Makes the table native gets, and gives it to the list when it says something new.
  private publish(): void {
    const { plain, rows, inputs, shown } = this;
    if (inputs === undefined) return;
    this.behind = false;
    this.sent = [this.from, this.to];
    const table = plain.slice();
    for (let index = this.from; index < this.to; index++) {
      const row = plain[index] as Row<T>;
      const own = row.twin === true ? undefined : rows.get(row.key);
      if (own === undefined) continue;
      if (own.item === row.item && own.index === index && own.kind === row.kind) continue;
      const { built, nodes } = own;
      const type = built === undefined ? row.kind : NATIVE + row.kind;
      rows.set(row.key, { ...row, type, built, nodes, was: own.was });
    }
    // A cell that React no longer runs keeps what it showed last, and nothing of React. Far away it is the app's row again.
    for (const [key, own] of rows) {
      if (this.runs(own.index)) continue;
      const near = own.index >= this.from - KEEP && own.index < this.to + KEEP;
      if (near && own.built !== undefined) Object.assign(own.built, EMPTY);
      else rows.delete(key);
    }
    for (const own of rows.values()) {
      const at = plain[own.index];
      if (at?.key === own.key && at.twin !== true && !this.inView.has(own.key))
        table[own.index] = own;
    }
    const same = shown !== undefined && !differs(table, shown.table);
    if (same && shown.from === inputs) return;
    this.shown = { table: same ? shown.table : table, from: inputs };
    this.show(this.shown);
  }
}

const told = new Set<string>();
function tell(why: string): void {
  if (!isDev || told.has(why)) return;
  told.add(why);
  console.log(`[Flume] nativeRows: a row stays with React, ${why}`);
}
