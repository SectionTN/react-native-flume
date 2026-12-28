import { type Context, createContext, type ReactNode } from 'react';
import { isDev } from '../store';

// A React renderer whose views are plain nodes. React runs the rows of a list in it, with their state and effects, ahead of the
// list's own views, and each row's nodes become a cell tree.

export type Fiber = {
  type: unknown;
  return: Fiber | null;
  ref: unknown;
  refCleanup?: unknown;
  alternate?: Fiber | null;
  memoizedProps: Record<string, unknown> | null;
};
export type HostNode = {
  // Its own for as long as React keeps the view, so a press finds the view it was in.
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
};
export type TextNode = { text: string; up: HostNode | null; hidden?: boolean };

// The host element around a row, with the row's key.
export const ROW = 'FlumeRow';
// The host element around the separator of a row, inside of ROW.
export const LINE = 'FlumeLine';
// What a row whose component threw holds.
export const FAILED = 'FlumeFailed';

type Container = { rows: Set<HostNode> };
type Any = never;
type Reconciler = {
  createContainer: (...args: unknown[]) => unknown;
  updateContainerSync: (element: ReactNode, root: unknown, parent: null, done: null) => void;
  flushSyncWork: () => void;
  injectIntoDevTools: () => void;
};

const nothing = () => null;
// React wants one that is not null.
const HOST_CONTEXT = {};
const noop = () => {};
const no = () => false;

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
  // Renders now. The rows it changed are in the next call of onChange, or in changed when it runs inside of this one.
  render: (element: ReactNode) => void;
  unmount: () => void;
};

// Null in an app whose React this renderer does not know.
export function rowRenderer(): ((onChange: (rows: HostNode[]) => void) => RowRoot) | null {
  let create: (config: object) => Reconciler;
  let defaultPriority: number;
  try {
    create = require('react-reconciler');
    defaultPriority = require('react-reconciler/constants').DefaultEventPriority;
  } catch {
    return null;
  }
  let priority = 0;
  let nodes = 0;
  const changed = new Map<Container, Set<HostNode>>();
  const containers = new WeakMap<HostNode, Container>();
  const listeners = new WeakMap<Container, (rows: HostNode[]) => void>();

  const mark = (node: HostNode | null) => {
    let row = node;
    while (row !== null && row.type !== ROW) row = row.up;
    const container = row === null ? undefined : containers.get(row);
    if (row === null || container === undefined) return;
    const rows = changed.get(container) ?? new Set();
    changed.set(container, rows.add(row));
  };
  class Node implements HostNode {
    readonly id = ++nodes;
    children: (HostNode | TextNode)[] = [];
    up: HostNode | null = null;
    hidden?: boolean;
    sought?: boolean;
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
      const { view } = this.node;
      if (view === undefined) this.node.seek();
      return view?.__nativeTag ?? view?._nativeTag ?? NOWHERE;
    }

    // Every step of an animation that JS drives comes here.
    setNativeProps(props: HostNode['props']): void {
      const { node } = this;
      if (node.view !== undefined) {
        node.view.setNativeProps?.(props);
        return;
      }
      const style = [node.props.style, props.style];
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

  const tell = () => {
    for (const [container, rows] of changed) {
      changed.delete(container);
      listeners.get(container)?.([...rows]);
    }
  };
  const take = (child: HostNode | TextNode) => {
    const siblings = child.up?.children;
    const at = siblings?.indexOf(child) ?? -1;
    if (at >= 0) siblings?.splice(at, 1);
  };
  const hide = (node: HostNode | TextNode, hidden: boolean) => {
    node.hidden = hidden;
    mark(isText(node) ? node.up : node);
  };
  const append = (parent: HostNode, child: HostNode | TextNode) => {
    child.up = parent;
    parent.children.push(child);
  };
  const enter = (container: Container, row: HostNode) => {
    containers.set(row, container);
    container.rows.add(row);
    mark(row);
  };

  const reconciler = create({
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    supportsMicrotasks: false,
    // React keeps two values of each context, and React Native's renderer has the second one.
    isPrimaryRenderer: true,
    noTimeout: -1,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,
    getRootHostContext: () => HOST_CONTEXT,
    getChildHostContext: (context: unknown) => context,
    getPublicInstance: (node: Node | TextNode) => (isText(node) ? node : node.instance),
    prepareForCommit: nothing,
    preparePortalMount: noop,
    resetAfterCommit: tell,
    createInstance: (
      type: string,
      props: HostNode['props'],
      _root: Any,
      _context: Any,
      fiber: Fiber,
    ): HostNode => new Node(type, props, fiber),
    createTextInstance: (text: string): TextNode => ({ text, up: null }),
    appendInitialChild: append,
    finalizeInitialChildren: no,
    shouldSetTextContent: no,
    appendChild: (parent: HostNode, child: HostNode | TextNode) => {
      take(child);
      append(parent, child);
      mark(parent);
    },
    insertBefore: (parent: HostNode, child: HostNode | TextNode, before: HostNode | TextNode) => {
      take(child);
      child.up = parent;
      parent.children.splice(parent.children.indexOf(before), 0, child);
      mark(parent);
    },
    removeChild: (parent: HostNode, child: HostNode | TextNode) => {
      take(child);
      mark(parent);
    },
    appendChildToContainer: enter,
    // The list has the order of the rows.
    insertInContainerBefore: enter,
    removeChildFromContainer: (container: Container, row: HostNode) => container.rows.delete(row),
    clearContainer: (container: Container) => container.rows.clear(),
    commitUpdate: (
      node: HostNode,
      _type: string,
      _before: Any,
      props: HostNode['props'],
      fiber: Fiber,
    ) => {
      node.props = props;
      node.fiber = fiber;
      mark(node);
    },
    commitTextUpdate: (node: TextNode, _before: string, text: string) => {
      node.text = text;
      mark(node.up);
    },
    resetTextContent: noop,
    hideInstance: (node: HostNode) => hide(node, true),
    unhideInstance: (node: HostNode) => hide(node, false),
    hideTextInstance: (node: TextNode) => hide(node, true),
    unhideTextInstance: (node: TextNode) => hide(node, false),
    detachDeletedInstance: noop,
    getInstanceFromNode: nothing,
    beforeActiveInstanceBlur: noop,
    afterActiveInstanceBlur: noop,
    prepareScopeUpdate: noop,
    getInstanceFromScope: nothing,
    setCurrentUpdatePriority: (next: number) => {
      priority = next;
    },
    getCurrentUpdatePriority: () => priority,
    resolveUpdatePriority: () => priority || defaultPriority,
    resolveEventType: nothing,
    resolveEventTimeStamp: () => -1.1,
    trackSchedulerEvent: noop,
    shouldAttemptEagerTransition: no,
    requestPostPaintCallback: noop,
    maySuspendCommit: no,
    maySuspendCommitOnUpdate: no,
    maySuspendCommitInSyncRender: no,
    preloadInstance: () => true,
    startSuspendingCommit: nothing,
    suspendInstance: noop,
    waitForCommitToBeReady: nothing,
    getSuspendedCommitReason: nothing,
    NotPendingTransition: null,
    HostTransitionContext: createContext(null) as Context<null>,
    resetFormInstance: noop,
    bindToConsole: (method: 'error' | 'warn', args: unknown[]) =>
      console[method].bind(console, ...args),
  });

  // Fast Refresh reaches the renderers that tell the developer tools about themselves.
  if (isDev) reconciler.injectIntoDevTools();

  return (onChange) => {
    const container: Container = { rows: new Set() };
    listeners.set(container, onChange);
    // Every row has a boundary, so an error that gets here is one the list itself would report.
    const report = (error: unknown) => console.error(error);
    const root = reconciler.createContainer(
      container,
      1,
      null,
      false,
      null,
      'flume',
      report,
      noop,
      noop,
      noop,
    );
    const render = (element: ReactNode) => {
      reconciler.updateContainerSync(element, root, null, null);
      reconciler.flushSyncWork();
    };
    return { rows: container.rows, render, unmount: () => render(null) };
  };
}
