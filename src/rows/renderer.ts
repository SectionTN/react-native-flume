import { type Context, createContext, type ReactNode } from 'react';

// A React renderer whose views are plain nodes. React runs the rows of a list in it, with their state and effects, ahead of the
// list's own views, and each row's nodes become a cell tree.

export type Fiber = {
  type: unknown;
  return: Fiber | null;
  memoizedProps: Record<string, unknown> | null;
};
export type HostNode = {
  type: string;
  props: Record<string, unknown>;
  children: (HostNode | TextNode)[];
  up: HostNode | null;
  fiber: Fiber;
  // The view React made for it, when the row is one that React draws from the nodes.
  view?: unknown;
};
export type TextNode = { text: string; up: HostNode | null };

// The host element around a row, with the row's key.
export const ROW = 'FlumeRow';
// What a row whose component threw holds.
export const FAILED = 'FlumeFailed';

type Container = { rows: Set<HostNode> };
type Any = never;
type Reconciler = {
  createContainer: (...args: unknown[]) => unknown;
  updateContainerSync: (element: ReactNode, root: unknown, parent: null, done: null) => void;
  flushSyncWork: () => void;
};

const nothing = () => null;
// React wants one that is not null.
const HOST_CONTEXT = {};
const noop = () => {};
const no = () => false;

const isText = (node: HostNode | TextNode): node is TextNode => 'text' in node;

// What a ref to a view of a row gets. A cell has no view to measure or to focus.
const viewOf = (node: HostNode) => {
  const call =
    (name: string) =>
    (...args: unknown[]) =>
      (node.view as Record<string, ((...args: unknown[]) => unknown) | undefined> | null)?.[name]?.(
        ...args,
      );
  return Object.fromEntries(
    ['measure', 'measureInWindow', 'measureLayout', 'setNativeProps', 'focus', 'blur'].map(
      (name) => [name, call(name)],
    ),
  );
};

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
  const take = (child: HostNode | TextNode) => {
    const siblings = child.up?.children;
    const at = siblings?.indexOf(child) ?? -1;
    if (at >= 0) siblings?.splice(at, 1);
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
    // The list's own renderer is the primary one, and each keeps its own values of a context.
    isPrimaryRenderer: false,
    noTimeout: -1,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,
    getRootHostContext: () => HOST_CONTEXT,
    getChildHostContext: (context: unknown) => context,
    getPublicInstance: (node: HostNode | TextNode) => (isText(node) ? node : viewOf(node)),
    prepareForCommit: nothing,
    preparePortalMount: noop,
    resetAfterCommit: (container: Container) => {
      const rows = changed.get(container);
      if (rows === undefined) return;
      changed.delete(container);
      listeners.get(container)?.([...rows]);
    },
    createInstance: (
      type: string,
      props: HostNode['props'],
      _root: Any,
      _context: Any,
      fiber: Fiber,
    ): HostNode => ({
      type,
      props,
      children: [],
      up: null,
      fiber,
    }),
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
    hideInstance: noop,
    unhideInstance: noop,
    hideTextInstance: noop,
    unhideTextInstance: noop,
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
      noop,
      noop,
      report,
      noop,
    );
    const render = (element: ReactNode) => {
      reconciler.updateContainerSync(element, root, null, null);
      reconciler.flushSyncWork();
    };
    return { rows: container.rows, render, unmount: () => render(null) };
  };
}
