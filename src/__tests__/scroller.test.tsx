import {
  Component,
  createElement,
  createRef,
  forwardRef,
  type ReactNode,
  type Ref,
  StrictMode,
  useEffect,
  useImperativeHandle,
  useState,
} from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inScrollComponent } from '../scroller';
import type { FlumeRef, ScrollComponentProps } from '../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nativeView = { native: true };
const mounts = vi.fn();
const handle = { list: true };
const List = forwardRef<unknown, Record<string, unknown>>(function List(props, ref) {
  useImperativeHandle(ref, () => handle, []);
  useImperativeHandle(props.hostRef as Ref<unknown>, () => nativeView, []);
  useEffect(() => mounts(), []);
  return createElement('List', props);
});
const InScroll = inScrollComponent(List as never);
type Render = (props: ScrollComponentProps) => ReactNode;
const list = (render: unknown, props: object = {}, listRef: unknown = null) =>
  createElement(InScroll, {
    props: { data: ['a'], ...props, renderScrollComponent: render },
    listRef: listRef as never,
  });

function mount(element: ReturnType<typeof createElement>): ReactTestRenderer {
  let tree: ReactTestRenderer | undefined;
  act(() => {
    tree = create(element);
  });
  return tree as ReactTestRenderer;
}
const shown = (tree: ReactTestRenderer) => tree.root.findByType('List' as never).props;

afterEach(() => {
  vi.restoreAllMocks();
  mounts.mockClear();
});

describe('renderScrollComponent', () => {
  it('draws the list as the scroll view of the component, whose props win', () => {
    const onLayout = () => {};
    const render: Render = ({ ScrollViewComponent, ...props }) =>
      createElement(
        'wrapper',
        null,
        <ScrollViewComponent {...props} onLayout={onLayout} contentInset={{ bottom: 20 }}>
          {createElement('spacer')}
        </ScrollViewComponent>,
      );
    const tree = mount(list(render, { onLayout: () => {}, horizontal: true }));
    expect(tree.root.findAllByType('wrapper' as never)).toHaveLength(1);
    expect(tree.root.findAllByType('spacer' as never)).toHaveLength(0);
    expect(shown(tree)).toMatchObject({
      data: ['a'],
      horizontal: true,
      onLayout,
      contentInset: { bottom: 20 },
      renderScrollComponent: undefined,
    });
    expect(shown(tree).children).toBeUndefined();
  });

  it('keeps what the component takes for itself', () => {
    const render: Render = (props) => {
      const {
        ScrollViewComponent,
        inverted: _,
        ...rest
      } = props as ScrollComponentProps & {
        inverted?: boolean;
      };
      return createElement(ScrollViewComponent, rest);
    };
    expect(shown(mount(list(render, { inverted: true }))).inverted).toBe(true);
  });

  it('gives the component the native view and the app the list', () => {
    const scrollRef = createRef<unknown>();
    const listRef = createRef<FlumeRef>();
    const render: Render = ({ ScrollViewComponent }) => <ScrollViewComponent ref={scrollRef} />;
    const tree = mount(list(render, {}, listRef));
    expect(scrollRef.current).toBe(nativeView);
    expect(listRef.current).toBe(handle);
    act(() => tree.unmount());
    expect(scrollRef.current).toBeNull();
    expect(listRef.current).toBeNull();
  });

  it('has the list tell its scrolling to a component that listens to the native view', () => {
    const render: Render = ({ ScrollViewComponent }) => <ScrollViewComponent />;
    const onScroll = () => {};
    expect(shown(mount(list(render))).onScroll).toBeTypeOf('function');
    expect(shown(mount(list(render, { onScroll }))).onScroll).toBe(onScroll);
  });

  it('leaves the ref of the component alone when the app passes a new one', () => {
    const scrollRef = vi.fn();
    const render: Render = ({ ScrollViewComponent }) => <ScrollViewComponent ref={scrollRef} />;
    const tree = mount(list(render, {}, vi.fn()));
    const second = vi.fn();
    act(() => tree.update(list(render, {}, second)));
    expect(second).toHaveBeenCalledWith(handle);
    expect(scrollRef.mock.calls).toEqual([[nativeView]]);
  });

  it('opens where the app says, not at the zero every scroll view starts with', () => {
    const at =
      (y: number): Render =>
      ({ ScrollViewComponent, ...props }) =>
        createElement(ScrollViewComponent, { ...props, contentOffset: { x: 0, y } });
    const own = { x: 0, y: 40 };
    expect(shown(mount(list(at(0)))).contentOffset).toBeUndefined();
    expect(shown(mount(list(at(0), { contentOffset: own }))).contentOffset).toBe(own);
    expect(shown(mount(list(at(90)))).contentOffset).toEqual({ x: 0, y: 90 });
  });

  it('keeps the list mounted when the function is a new one', () => {
    const render = (): Render => (props) => createElement(props.ScrollViewComponent, props);
    const tree = mount(list(render(), { horizontal: false }));
    act(() => tree.update(list(render(), { horizontal: true })));
    expect(shown(tree).horizontal).toBe(true);
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('takes a component with hooks and a class', () => {
    function WithHooks({ ScrollViewComponent, ...props }: ScrollComponentProps) {
      const [bottom] = useState(12);
      return <ScrollViewComponent {...props} contentInset={{ bottom }} />;
    }
    class AsClass extends Component<ScrollComponentProps> {
      override render() {
        const { ScrollViewComponent, ...props } = this.props;
        return <ScrollViewComponent {...props} bounces={false} />;
      }
    }
    expect(shown(mount(list(WithHooks))).contentInset).toEqual({ bottom: 12 });
    expect(shown(mount(list(AsClass))).bounces).toBe(false);
    expect(shown(mount(list(forwardRef(WithHooks)))).contentInset).toEqual({ bottom: 12 });
  });

  it('shows the list alone when the component has a scroll view of its own', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const listRef = createRef<FlumeRef>();
    const tree = mount(list(() => createElement('other'), { horizontal: true }, listRef));
    expect(tree.root.findAllByType('other' as never)).toHaveLength(0);
    expect(shown(tree).horizontal).toBe(true);
    expect(listRef.current).toBe(handle);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('ScrollViewComponent');
  });

  it('works under StrictMode', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const render: Render = (props) => createElement(props.ScrollViewComponent, props);
    const tree = mount(createElement(StrictMode, null, list(render)));
    expect(shown(tree).data).toEqual(['a']);
    expect(warn).not.toHaveBeenCalled();
  });
});
