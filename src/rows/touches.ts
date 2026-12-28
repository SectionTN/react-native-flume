import type { HostNode } from './renderer';
import type { Followed } from './tree';

// What a handler written for React Native gets, as native tells only which row was pressed.
export const pressEvent = (target: unknown) => ({
  currentTarget: target,
  target,
  nativeEvent: {},
  preventDefault() {},
  stopPropagation() {},
  persist() {},
});

type Call = ((event: object) => unknown) | null | undefined;

// Pressable measures its view when a touch starts, to know when the finger leaves it. Native tells that here.
const NOT_MEASURED = { measure() {} };

// Hands the touches native tells of to the pressables of the rows that have to hear of them. One at a time goes down.
export class Touches {
  private readonly down = new Map<string, { node: HostNode; how: Followed }>();

  in(node: HostNode, id: string, how: Followed | undefined): void {
    if (how === undefined) return;
    this.down.set(id, { node, how });
    if (how.type === 'handlers') (how.props.onPressIn as Call)?.(pressEvent(node.instance));
    else (node.props.onResponderGrant as Call)?.(pressEvent(NOT_MEASURED));
  }

  // The finger left without a press, or a press was told before.
  out(id: string): void {
    const touch = this.down.get(id);
    if (touch === undefined) return;
    this.down.delete(id);
    const { node, how } = touch;
    const event = pressEvent(node.instance);
    if (how.type === 'handlers') (how.props.onPressOut as Call)?.(event);
    else (node.props.onResponderTerminate as Call)?.(event);
  }

  // True when the pressable makes the press itself out of the end of its touch.
  press(id: string): boolean {
    const touch = this.down.get(id);
    if (touch?.how.type !== 'state') return false;
    this.down.delete(id);
    (touch.node.props.onResponderRelease as Call)?.(pressEvent(touch.node.instance));
    return true;
  }
}
