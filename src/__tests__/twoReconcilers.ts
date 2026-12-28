import { createContext, type ReactNode } from 'react';
import createReconciler from 'react-reconciler';
import { type Host, Root } from '../rows/reconciler';

// The same small views on React's reconciler and on the one of the rows, to compare what a tree of components does in both.

export type View = {
  type: string;
  props: Record<string, unknown>;
  children: (View | Words)[];
  hidden: boolean;
};
export type Words = { text: string; hidden: boolean };
export type Tree = {
  children: (View | Words)[];
  errors: string[];
  render: (element: ReactNode) => void;
};

const isWords = (view: View | Words): view is Words => 'text' in view;

// What waits for data is hidden under its fallback, and only what shows has to be the same.
export const print = (views: (View | Words)[], hidden = true): string =>
  views
    .map((view) => {
      if (view.hidden && !hidden) return '';
      const mark = view.hidden ? '~' : '';
      if (isWords(view)) return `${mark}${view.text}`;
      const { id } = view.props;
      const name = id === undefined ? view.type : `${view.type}#${id}`;
      return `${mark}<${name}>${print(view.children, hidden)}</>`;
    })
    .join('');

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function ours(): Tree {
  const tree: Tree = { children: [], errors: [], render: () => {} };
  const host: Host<View, Words> = {
    createNode: (type, props) => ({ type, props, children: [], hidden: false }),
    createText: (text) => ({ text, hidden: false }),
    updateNode: (view, props) => {
      view.props = props;
    },
    updateText: (words, text) => {
      words.text = text;
    },
    setChildren: (view, children) => {
      view.children = children;
    },
    setRootChildren: (children) => {
      tree.children = children;
    },
    setHidden: (view, hidden) => {
      view.hidden = hidden;
    },
    instanceOf: (view) => view,
    committed: () => {},
    report: (error) => tree.errors.push(messageOf(error)),
  };
  const root = new Root(host as Host<unknown, unknown>);
  tree.render = (element) => root.render(element);
  return tree;
}

export function reacts(): Tree {
  const nothing = () => null;
  const noop = () => {};
  const no = () => false;
  const context = {};
  let priority = 0;
  const take = (list: (View | Words)[], child: View | Words) => {
    const at = list.indexOf(child);
    if (at >= 0) list.splice(at, 1);
  };
  const add = (list: (View | Words)[], child: View | Words, before?: View | Words) => {
    take(list, child);
    if (before === undefined) list.push(child);
    else list.splice(list.indexOf(before), 0, child);
  };
  const reconciler = createReconciler({
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    supportsMicrotasks: false,
    isPrimaryRenderer: true,
    noTimeout: -1,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,
    getRootHostContext: () => context,
    getChildHostContext: () => context,
    getPublicInstance: (view: View) => view,
    prepareForCommit: nothing,
    preparePortalMount: noop,
    resetAfterCommit: noop,
    createInstance: (type: string, props: View['props']): View => ({
      type,
      props,
      children: [],
      hidden: false,
    }),
    createTextInstance: (text: string): Words => ({ text, hidden: false }),
    appendInitialChild: (view: View, child: View) => add(view.children, child),
    finalizeInitialChildren: no,
    shouldSetTextContent: no,
    appendChild: (view: View, child: View) => add(view.children, child),
    insertBefore: (view: View, child: View, before: View) => add(view.children, child, before),
    removeChild: (view: View, child: View) => take(view.children, child),
    appendChildToContainer: (tree: Tree, child: View) => add(tree.children, child),
    insertInContainerBefore: (tree: Tree, child: View, before: View) =>
      add(tree.children, child, before),
    removeChildFromContainer: (tree: Tree, child: View) => take(tree.children, child),
    clearContainer: (tree: Tree) => {
      tree.children = [];
    },
    commitUpdate: (view: View, _type: string, _old: unknown, props: View['props']) => {
      view.props = props;
    },
    commitTextUpdate: (words: Words, _old: string, text: string) => {
      words.text = text;
    },
    resetTextContent: noop,
    hideInstance: (view: View) => {
      view.hidden = true;
    },
    unhideInstance: (view: View) => {
      view.hidden = false;
    },
    hideTextInstance: (words: Words) => {
      words.hidden = true;
    },
    unhideTextInstance: (words: Words) => {
      words.hidden = false;
    },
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
    // Every update is one React may not cut into parts, as on the reconciler of the rows.
    resolveUpdatePriority: () => priority || 2,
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
    suspendOnActiveViewTransition: noop,
    waitForCommitToBeReady: nothing,
    getSuspendedCommitReason: nothing,
    NotPendingTransition: null,
    HostTransitionContext: createContext(null),
    resetFormInstance: noop,
    bindToConsole: () => noop,
  } as never) as unknown as {
    createContainer: (...args: unknown[]) => unknown;
    updateContainerSync: (element: ReactNode, root: unknown, parent: null, done: null) => void;
    flushSyncWork: () => void;
  };
  const tree: Tree = { children: [], errors: [], render: () => {} };
  const report = (error: unknown) => tree.errors.push(messageOf(error));
  const root = reconciler.createContainer(
    tree,
    1,
    null,
    false,
    null,
    'x',
    report,
    noop,
    noop,
    noop,
  );
  tree.render = (element) => {
    reconciler.updateContainerSync(element, root, null, null);
    reconciler.flushSyncWork();
  };
  return tree;
}
