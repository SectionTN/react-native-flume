// FlashList code from its README, with only the import and the component name changed.
import { ScrollView, Text, View } from 'react-native';
import { Flume, type ViewabilityConfigCallbackPairs, type ViewToken } from 'react-native-flume';

const DATA = [
  { title: 'First Item', kind: 1 },
  { title: 'Second Item', kind: 2 },
];

export function FlashListExample() {
  return (
    <Flume
      data={DATA}
      renderItem={({ item, target, extraData }) => (
        <Text>{target === 'Cell' ? item.title : String(extraData)}</Text>
      )}
      getItemType={(item) => item.kind}
      estimatedItemSize={50}
      drawDistance={250}
      onEndReached={null}
      onViewableItemsChanged={null}
      initialScrollIndex={3}
      initialScrollIndexParams={{ viewOffset: 20 }}
      maintainVisibleContentPosition={{
        autoscrollToBottomThreshold: 0.2,
        animateAutoScrollToBottom: false,
        startRenderingFromBottom: true,
      }}
    />
  );
}

export function FlashListSeparatorExample() {
  return (
    <Flume
      data={DATA}
      renderItem={({ item }) => <Text>{item.title}</Text>}
      ItemSeparatorComponent={({ leadingItem, trailingItem }) => (
        <View style={{ height: trailingItem?.kind === leadingItem.kind ? 1 : 8 }} />
      )}
      CellRendererComponent={(props) => <View {...props} style={[props.style, { opacity: 1 }]} />}
      ListHeaderComponent={<Text>Header</Text>}
      ListHeaderComponentStyle={{ paddingBottom: 8 }}
      ListFooterComponent={<Text>Footer</Text>}
      ListFooterComponentStyle={{ paddingTop: 8 }}
      contentContainerStyle={{ padding: 16, backgroundColor: '#ffffff' }}
    />
  );
}

export function FlashListScrollComponentExample() {
  return (
    <Flume
      data={DATA}
      renderItem={({ item }) => <Text>{item.title}</Text>}
      renderScrollComponent={ScrollView}
    />
  );
}

// FlashList's token has a timestamp, so its code may read one.
const seenAt = new Map<string, number>();
const markSeen = ({ changed }: { changed: ViewToken<(typeof DATA)[number]>[] }) => {
  for (const { key, timestamp } of changed) seenAt.set(key, timestamp);
};
const pairs: ViewabilityConfigCallbackPairs<(typeof DATA)[number]> = [
  { viewabilityConfig: { minimumViewTime: 250 }, onViewableItemsChanged: markSeen },
];

export function FlashListViewability() {
  return (
    <Flume
      data={DATA}
      renderItem={({ item }) => <Text>{item.title}</Text>}
      onViewableItemsChanged={markSeen}
      viewabilityConfigCallbackPairs={pairs}
    />
  );
}

export function FlashListGridExample({
  data,
}: {
  data: readonly { id: string; featured: boolean }[];
}) {
  return (
    <Flume
      data={data}
      numColumns={3}
      renderItem={({ item }) => <Text>{item.id}</Text>}
      overrideItemLayout={(layout, item, index, maxColumns, extraData) => {
        if (item.featured || extraData === index) layout.span = maxColumns;
      }}
      onLoad={({ elapsedTimeInMs }) => console.log(elapsedTimeInMs)}
    />
  );
}
