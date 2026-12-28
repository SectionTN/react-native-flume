import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { isExpo, tellTag } from './expo';
import { type Host, knowsReact, Root, type Unit } from './reconciler';

// Views that are plain nodes, for the rows of a list. The rows run with their state and effects ahead of the list's own views, and
// each row's nodes become a cell tree.

export type Fiber = {
  type: unknown;
  return: Fiber | null;
  ref: unknown;
  refCleanup?: unknown;
  alternate?: Fiber | null;
  memoizedProps: Record<string, unknown> | null;
  stateNode?: unknown;
};
export type HostNode = {
  // Its own for as long as the view is kept, so a press finds the view it was in.
  id: number;
  type: string;
  props: Record<string, unknown>;
  children: (HostNode | TextNode)[];
  up: HostNode | null;
  fiber: Fiber;
  // Takes the view React made for it, when the row is one that React draws from the nodes, and null once it is gone.
  readonly mounted: (view: unknown) => void;
  // What a ref to it holds.
  readonly instance: unknown;
  // Under a Suspense that shows its fallback, or in a hidden Activity.
  hidden?: boolean;
  // Something looked for its native view, such as a gesture that attaches to it.
  sought?: boolean;
  // Its handlers of touches run now.
  touched?: boolean;
  // Native drove an animation of its view, so its props no longer say how it looks.
  driven?: boolean;
};
export type TextNode = { text: string; up: HostNode | null; hidden?: boolean };

// The host element around a row, with the row's key.
export const ROW = 'FlumeRow';
// The host element around the separator of a row, inside of ROW.
export const LINE = 'FlumeLine';
// What a row whose component threw holds.
export const FAILED = 'FlumeFailed';

// Gives the ref of a view another view, as React does when it attaches one.
function attach(fiber: Fiber, view: unknown): void {
  const { ref, refCleanup } = fiber;
  if (typeof ref === 'function') {
    if (typeof refCleanup === 'function') refCleanup();
    else ref(null);
    const cleanup: unknown = ref(view);
    fiber.refCleanup = typeof cleanup === 'function' ? cleanup : null;
    if (fiber.alternate) fiber.alternate.refCleanup = fiber.refCleanup;
  } else if (ref !== null && typeof ref === 'object') {
    (ref as { current: unknown }).current = view;
  }
}

// Animated's own components, whose views are at rest until an animation starts. The one of Reanimated is AnimatedComponent.
const RESTING = /^Animated\((View|Text|Image)\)$/;

export const isResting = (fiber: Fiber) =>
  RESTING.test(String((fiber.type as { displayName?: unknown } | null)?.displayName));

// The Animated component that a view comes from.
export function animatedOf(node: HostNode): Fiber | undefined {
  for (let at = node.fiber.return; at !== null && typeof at.type !== 'string'; at = at.return) {
    if (isResting(at)) return at;
  }
  return undefined;
}

const isText = (node: HostNode | TextNode): node is TextNode => 'text' in node;

// A tag of React Native's new architecture that no view gets. An animation that native drives runs there until the real view is mounted.
const NOWHERE = 2_000_000_000;

type RealView = { __nativeTag?: number; _nativeTag?: number } & Record<
  string,
  ((...args: unknown[]) => unknown) | undefined
>;

export type RowRoot = {
  readonly rows: ReadonlySet<HostNode>;
  // Renders now, with every context at the place of its value. The rows it changed are in the calls of onChange before it returns.
  render: (element: ReactNode, contexts: readonly unknown[], values: readonly unknown[]) => void;
  // Leaves out the effects of a row that the next render has no more.
  forget: (row: HostNode) => void;
};

let ids = 0;
// The rows whose nodes changed since their list was told.
const changed = new Map<Rows, Set<HostNode>>();
type Rows = { rows: Set<HostNode>; onChange: (rows: HostNode[]) => void };
const listOf = new WeakMap<HostNode, Rows>();

const mark = (node: HostNode | null) => {
  let row = node;
  while (row !== null && row.type !== ROW) row = row.up;
  const list = row === null ? undefined : listOf.get(row);
  if (row === null || list === undefined) return;
  const rows = changed.get(list) ?? new Set();
  changed.set(list, rows.add(row));
};

const tell = () => {
  for (const [list, rows] of changed) {
    changed.delete(list);
    list.onChange([...rows]);
  }
};

class Node implements HostNode {
  readonly id = ++ids;
  children: (HostNode | TextNode)[] = [];
  up: HostNode | null = null;
  hidden?: boolean;
  sought?: boolean;
  touched?: boolean;
  driven?: boolean;
  view: RealView | undefined;
  // The calls to a ref that wait for the view.
  readonly waiting: ((view: RealView) => void)[] = [];
  private handle: Handle | undefined;
  private taken: ((view: unknown) => void) | undefined;

  constructor(
    readonly type: string,
    public props: HostNode['props'],
    public fiber: Fiber,
  ) {}

  // Where React Native's findNodeHandle looks for the native view of a component. It throws when it finds nothing.
  get canonical(): undefined {
    this.seek();
    return undefined;
  }

  seek(): void {
    if (this.sought === true) return;
    this.sought = true;
    mark(this);
    tell();
  }

  get instance(): unknown {
    this.handle ??= new Handle(this);
    return this.view ?? this.handle;
  }

  // The same function each time, or React would take the view away and give it back on every render.
  get mounted(): (view: unknown) => void {
    this.taken ??= (view) => {
      this.view = (view ?? undefined) as RealView | undefined;
      // The component of Animated in the row keeps the handle, and React draws another one on the real view.
      if (animatedOf(this) === undefined) attach(this.fiber, this.instance);
      if (this.view !== undefined && isExpo(this.type)) tellTag(this, this.view);
      if (this.view !== undefined) for (const call of this.waiting.splice(0)) call(this.view);
    };
    return this.taken;
  }
}

// What a ref to a view of a row gets. The view itself is there only once React draws the row.
class Handle {
  constructor(private readonly node: Node) {}

  private call(name: string, args: unknown[]): void {
    const { view, waiting } = this.node;
    if (view !== undefined) {
      view[name]?.(...args);
      return;
    }
    waiting.push((mounted) => mounted[name]?.(...args));
    this.node.seek();
  }

  // Where findNodeHandle looks first, such as for an animation that native drives.
  get _nativeTag(): number {
    const { view, type } = this.node;
    // The component of an Expo view always asks. treeOf sees who can use the answer.
    if (view === undefined && !isExpo(type) && !this.plays()) this.node.seek();
    // Only a component of Animated still has this handle once there is a view.
    if (view !== undefined) this.node.driven = true;
    return view?.__nativeTag ?? view?._nativeTag ?? NOWHERE;
  }

  // Whether Android's Pressable asks for the tag to play its ripple, which the cell does by itself.
  private plays(): boolean {
    const { touched, props } = this.node;
    const ripples = props.nativeBackgroundAndroid ?? props.nativeForegroundAndroid;
    return touched === true && ripples != null && animatedOf(this.node) === undefined;
  }

  // Every step of an animation that JS drives comes here.
  setNativeProps(props: HostNode['props']): void {
    const { node } = this;
    if (node.view !== undefined) {
      node.view.setNativeProps?.(props);
      return;
    }
    // One object, as an animation can go on for hours.
    const style = StyleSheet.flatten([node.props.style, props.style] as never);
    node.props = { ...node.props, ...props, style };
    mark(node);
    tell();
  }

  measure = (...args: unknown[]) => this.call('measure', args);
  measureInWindow = (...args: unknown[]) => this.call('measureInWindow', args);
  measureLayout = (...args: unknown[]) => this.call('measureLayout', args);
  focus = () => this.call('focus', []);
  blur = () => this.call('blur', []);
}

// Null in an app whose React this does not know.
export function rowRenderer(): ((onChange: (rows: HostNode[]) => void) => RowRoot) | null {
  if (!knowsReact) return null;
  return (onChange) => {
    const list: Rows = { rows: new Set(), onChange };
    const host: Host<Node, TextNode> = {
      createNode: (type, props, unit) => new Node(type, props, unit as unknown as Fiber),
      createText: (text) => ({ text, up: null }),
      updateNode: (node, props) => {
        node.props = props;
        mark(node);
      },
      updateText: (node, text) => {
        node.text = text;
        mark(node.up);
      },
      setChildren: (node, children) => {
        node.children = children;
        for (const child of children) child.up = node;
        mark(node);
      },
      setRootChildren: (children) => {
        const rows = children as HostNode[];
        const now = new Set(rows);
        for (const row of list.rows) if (!now.has(row)) list.rows.delete(row);
        for (const row of rows) {
          if (list.rows.has(row)) continue;
          list.rows.add(row);
          listOf.set(row, list);
          mark(row);
        }
      },
      setHidden: (node, hidden) => {
        if ((node.hidden === true) === hidden) return;
        node.hidden = hidden;
        mark(isText(node) ? node.up : node);
      },
      instanceOf: (node) => node.instance,
      committed: tell,
      // Every row has a boundary, so an error that gets here is one the list itself would report.
      report: (error) => console.error(error),
    };
    const root = new Root(host as Host<unknown, unknown>);
    return {
      rows: list.rows,
      render: (element, contexts, values) => {
        contexts.forEach((context, at) => {
          root.give(context, values[at]);
        });
        root.render(element);
      },
      forget: (row) => root.forget(row.fiber as unknown as Unit),
    };
  };
}
