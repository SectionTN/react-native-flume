import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { Flume, type ScrollComponentProps } from 'react-native-flume';

// Typed as react-native-keyboard-controller types it: an animated scroll view with a ref.
declare function KeyboardChatScrollView(props: {
  ScrollViewComponent?: React.ForwardRefExoticComponent<object>;
  inverted?: boolean;
}): ReactElement;

const ownScroll = ({ ScrollViewComponent, ...props }: ScrollComponentProps) => (
  <ScrollViewComponent {...props} contentInset={{ bottom: 40 }} />
);

export function ScrollComponentExample() {
  const shared = { data: ['a'], renderItem: ({ item }: { item: string }) => <Text>{item}</Text> };
  return (
    <>
      <Flume {...shared} renderScrollComponent={(props) => <KeyboardChatScrollView {...props} />} />
      <Flume {...shared} renderScrollComponent={ownScroll} />
    </>
  );
}
