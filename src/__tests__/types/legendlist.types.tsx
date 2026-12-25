// LegendList code from its README, with only the import and the names changed.
import { type ReactElement, useRef } from 'react';
import { Image, ScrollView, type ScrollViewProps, Text, View } from 'react-native';
import {
  Flume,
  type FlumeRef,
  type ListRenderItemInfo,
  type OnViewableItemsChanged,
} from 'react-native-flume';

interface UserData {
  id: string;
  name: string;
  photoUri: string;
}

export function LegendListExample({ data }: { data: UserData[] }) {
  const listRef = useRef<FlumeRef | null>(null);
  const renderItem = ({ item, data: all, type }: ListRenderItemInfo<UserData>) => (
    <View>
      <Image source={{ uri: item.photoUri }} />
      <Text>{`${item.name} ${all.length} ${type}`}</Text>
    </View>
  );
  return (
    <>
      <Flume
        data={data}
        renderItem={renderItem}
        keyExtractor={(item) => item.id}
        recycleItems={true}
        maintainVisibleContentPosition
        ref={listRef}
      />
      <Flume
        data={data}
        renderItem={renderItem}
        maintainVisibleContentPosition={{ data: true }}
        initialScrollIndex={{ index: 10, viewOffset: 0 }}
        estimatedItemSize={60}
      />
      <Flume data={data} renderItem={renderItem} initialScrollAtEnd />
      <Flume data={data} renderItem={renderItem} initialScrollIndex={5} initialScrollOffset={30} />
    </>
  );
}

export function LegendListSeparatorExample({ data }: { data: UserData[] }) {
  return (
    <Flume
      data={data}
      renderItem={({ item }) => <Text>{item.name}</Text>}
      keyExtractor={(item) => item.id}
      numColumns={2}
      columnWrapperStyle={{ columnGap: 16, rowGap: 16 }}
      ItemSeparatorComponent={({ leadingItem }) => <View style={{ height: leadingItem ? 1 : 0 }} />}
      ListHeaderComponent={<Text>Header</Text>}
      ListHeaderComponentStyle={{ marginBottom: 12 }}
      ListEmptyComponent={<Text>Empty</Text>}
      ListEmptyComponentStyle={{ flex: 1 }}
    />
  );
}

const renderScroll = (props: ScrollViewProps): ReactElement | null => <ScrollView {...props} />;

export function LegendListScrollComponentExample() {
  return (
    <Flume
      data={[{ id: '1' }]}
      renderItem={({ item }) => <Text>{item.id}</Text>}
      renderScrollComponent={renderScroll}
    >
      <Text>Ignored child</Text>
    </Flume>
  );
}

export function LegendListChatExample({ data }: { data: UserData[] }) {
  return (
    <>
      <Flume
        data={data}
        renderItem={({ item }) => <Text>{item.name}</Text>}
        keyExtractor={(item) => item.id}
        alignItemsAtEnd
        initialScrollAtEnd
        maintainScrollAtEnd
        maintainScrollAtEndThreshold={0.1}
      />
      <Flume
        data={data}
        renderItem={({ item }) => <Text>{item.name}</Text>}
        maintainScrollAtEnd={{
          animated: true,
          on: {
            dataChange: false,
            dataAppend: true,
            footerLayout: true,
            layout: true,
            itemLayout: true,
          },
        }}
      />
    </>
  );
}

// LegendList exports the handler's type, which may be null.
export function LegendListViewability({
  data,
  onSeen,
}: {
  data: UserData[];
  onSeen: OnViewableItemsChanged<UserData>;
}) {
  return (
    <Flume
      data={data}
      renderItem={({ item }) => <Text>{item.name}</Text>}
      onViewableItemsChanged={onSeen}
    />
  );
}
