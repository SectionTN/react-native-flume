import type { CellImageNews, PressPoint } from '../types';
import type { HostNode } from './renderer';
import { type Followed, sameValue } from './tree';

// What a handler written for React Native gets, as native tells only which row was pressed.
export const pressEvent = (target: unknown, at?: PressPoint) => ({
  currentTarget: target,
  target,
  nativeEvent: { ...at },
  preventDefault() {},
  stopPropagation() {},
  persist() {},
});

type Call = ((event: object) => unknown) | null | undefined;

// What each Image was told of its source.
const told = new WeakMap<HostNode, { source: unknown; started: boolean; end: number }>();

// Calls the handlers of an Image in the order React Native does. A row that comes back on the screen loads its images again, and React
// Native, whose views stay, tells it once.
export function tellImage(node: HostNode, news: Omit<CellImageNews, 'key' | 'id'>): void {
  const { props, instance } = node;
  const tell = (name: string, nativeEvent: object) =>
    (props[name] as Call)?.({ ...pressEvent(instance), nativeEvent });
  const { stage, width, height, error } = news;
  let before = told.get(node);
  if (before === undefined || !sameValue(before.source, props.source)) {
    before = { source: props.source, started: false, end: 0 };
    told.set(node, before);
  }
  if (stage === 0) {
    if (!before.started) tell('onLoadStart', {});
    before.started = true;
    return;
  }
  if (before.end === stage) return;
  before.end = stage;
  if (stage === 1) {
    const [source] = [props.source].flat() as ({ uri?: string } | undefined)[];
    tell('onLoad', { source: { uri: source?.uri, width, height } });
  } else tell('onError', { error });
  tell('onLoadEnd', {});
}

// Pressable measures its view when a touch starts, to know when the finger leaves it. Native tells that here.
const unmeasured = (view: unknown) =>
  Object.create(view as object, { measure: { value: () => {} } }) as unknown;

// Android's Pressable sends its ripple to the view during a touch. The cell plays it by itself.
function during(node: HostNode, call: () => void): void {
  node.touched = true;
  try {
    call();
  } finally {
    node.touched = false;
  }
}

// Hands the touches native tells of to the pressables of the rows that have to hear of them. One at a time goes down.
export class Touches {
  private readonly down = new Map<string, { node: HostNode; how: Followed; since: number }>();

  in(node: HostNode, id: string, how: Followed | undefined, at?: PressPoint): void {
    if (how === undefined) return;
    this.down.set(id, { node, how, since: Date.now() });
    if (how.type === 'handlers') (how.props.onPressIn as Call)?.(pressEvent(node.instance, at));
    else
      during(node, () =>
        (node.props.onResponderGrant as Call)?.(pressEvent(unmeasured(node.instance), at)),
      );
  }

  // The finger left without a press, or a press was told before.
  out(id: string, at?: PressPoint): void {
    const touch = this.down.get(id);
    if (touch === undefined) return;
    this.down.delete(id);
    const { node, how } = touch;
    const event = pressEvent(node.instance, at);
    if (how.type === 'handlers') (how.props.onPressOut as Call)?.(event);
    else during(node, () => (node.props.onResponderTerminate as Call)?.(event));
  }

  // React Native tells the end of a touch before its press, unless the finger was down for less than a press lasts there.
  endsFirst(id: string): boolean {
    const touch = this.down.get(id);
    return touch?.how.type === 'handlers' && Date.now() - touch.since >= touch.how.least;
  }

  // True when the pressable makes the press itself out of the end of its touch.
  press(id: string, at?: PressPoint): boolean {
    const touch = this.down.get(id);
    const release = touch?.node.props.onResponderRelease as Call;
    if (touch?.how.type !== 'state' || typeof release !== 'function') return false;
    this.down.delete(id);
    const { node } = touch;
    during(node, () => release(pressEvent(node.instance, at)));
    return true;
  }
}
