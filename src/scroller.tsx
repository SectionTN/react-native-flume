import {
  type ComponentType,
  createContext,
  createElement,
  forwardRef,
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isDev } from './dev';
import type { FlumeProps, FlumeRef, ScrollComponentProps } from './types';

type Props = Record<string, unknown>;
type RenderScroll = NonNullable<FlumeProps<unknown>['renderScrollComponent']>;
type Wrapped = { props: Props; listRef: Ref<FlumeRef>; drawn: RefObject<boolean> };

// The wrappers animate native props and read the ref on the UI thread, which only Reanimated's own component allows.
function animated(component: ComponentType<Props>): ComponentType<Props> {
  try {
    return require('react-native-reanimated').default.createAnimatedComponent(component);
  } catch {
    return component;
  }
}

const ignore = () => {};
const isZero = (offset: unknown) => {
  const { x, y } = (offset ?? {}) as { x?: number; y?: number };
  return x === 0 && y === 0;
};

// It has a place of its own in the tree, so it can use hooks, and a new function each render does not mount the list again.
function Scroll({ render, given }: { render: RenderScroll; given: ScrollComponentProps }) {
  const called = typeof render === 'function' && !render.prototype?.isReactComponent;
  if (called) return (render as (props: ScrollComponentProps) => ReactNode)(given);
  return createElement(render as unknown as ComponentType<ScrollComponentProps>, given);
}

// Lets another library's scroll component wrap a list. The list itself is the scroll view that component renders.
export function inScrollComponent(List: ComponentType<Props>) {
  const Current = createContext<Wrapped | null>(null);

  const ListAsScrollView = forwardRef<unknown, Props>(function FlumeScrollView(
    { children: _, ...given },
    scrollRef,
  ) {
    const { props, listRef, drawn } = useContext(Current) as Wrapped;
    useLayoutEffect(() => {
      drawn.current = true;
    }, [drawn]);
    const all: Props = { ...props, ...given };
    // The component can listen to the native view alone, which tells its scrolling only when it is asked to.
    all.onScroll ??= props.onScroll ?? ignore;
    // Every scroll view starts at 0, so that is no wish of the component, and the list can open somewhere else.
    if (isZero(given.contentOffset)) all.contentOffset = props.contentOffset;
    return <List {...all} renderScrollComponent={undefined} hostRef={scrollRef} ref={listRef} />;
  });
  let scrollView: ComponentType<Props> | undefined;

  return function InScrollComponent({ props, listRef }: { props: Props; listRef: Ref<FlumeRef> }) {
    const drawn = useRef(false);
    const [alone, setAlone] = useState(false);
    // Before the first frame, so a component that renders a scroll view of its own never shows an empty one.
    useLayoutEffect(() => {
      if (drawn.current) return;
      if (isDev) {
        console.warn(
          'Flume: renderScrollComponent has to render the ScrollViewComponent in its props. The list shows without it',
        );
      }
      setAlone(true);
    }, []);
    const wrapped = useMemo(() => ({ props, listRef, drawn }), [props, listRef]);
    const { renderScrollComponent, children: _, ...given } = props;
    if (alone) return <List {...given} ref={listRef} />;
    scrollView ??= animated(ListAsScrollView as ComponentType<Props>);
    return (
      <Current.Provider value={wrapped}>
        <Scroll
          render={renderScrollComponent as RenderScroll}
          given={{ ...given, ScrollViewComponent: scrollView }}
        />
      </Current.Provider>
    );
  };
}
