// A list component of an app's own, typed for FlatList, keeps its type around Flume.
import type { FlatListProps } from 'react-native';
import { Flume } from 'react-native-flume';

export function AppList<T>(props: FlatListProps<T>) {
  return <Flume {...props} />;
}

export function AppPaddedList<T>({ contentContainerStyle, ...props }: FlatListProps<T>) {
  return <Flume {...props} contentContainerStyle={[contentContainerStyle, { padding: 16 }]} />;
}
