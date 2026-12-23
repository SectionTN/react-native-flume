// SectionList code from React Native's docs, with only the import changed.
import { useRef } from 'react';
import {
  type SectionListData as RNSectionListData,
  type SectionListRenderItem as RNSectionListRenderItem,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  cell,
  type SectionHead,
  SectionList,
  type SectionListData,
  type SectionListProps,
  type SectionListRenderItem,
} from 'react-native-flume';

const DATA = [
  { title: 'Main dishes', data: ['Pizza', 'Burger', 'Risotto'] },
  { title: 'Sides', data: ['French Fries', 'Onion Rings', 'Fried Shrimps'] },
];

export const SectionListExample = () => (
  <SectionList
    sections={DATA}
    keyExtractor={(item, index) => item + index}
    renderItem={({ item }) => (
      <View style={styles.item}>
        <Text style={styles.title}>{item}</Text>
      </View>
    )}
    renderSectionHeader={({ section: { title } }) => <Text style={styles.header}>{title}</Text>}
  />
);

type Contact = { id: string; name: string };
type Letter = { letter: string };

const renderContact: SectionListRenderItem<Contact, Letter> = ({ item, index, section }) => (
  <Text>{`${section.letter} ${index} ${item.name} of ${section.data.length}`}</Text>
);

const letters: SectionListData<Contact, Letter>[] = [
  { key: 'a', letter: 'A', data: [{ id: '1', name: 'Ada' }] },
  {
    letter: 'B',
    data: [{ id: '2', name: 'Bob' }],
    renderItem: renderContact,
    ItemSeparatorComponent: () => <View />,
    keyExtractor: (contact) => contact.id,
  },
];

export function Contacts() {
  const list = useRef<SectionList>(null);
  const typed = useRef<SectionList<Contact, Letter>>(null);
  const common: Partial<SectionListProps<Contact, Letter>> = {
    stickySectionHeadersEnabled: true,
    ListFooterComponent: <Text>End</Text>,
  };
  return (
    <>
      <SectionList
        {...common}
        ref={list}
        sections={letters}
        renderItem={renderContact}
        renderSectionFooter={({ section }) => <Text>{section.letter}</Text>}
        ItemSeparatorComponent={({ leadingItem }) => <Text>{leadingItem.name}</Text>}
        SectionSeparatorComponent={<View />}
        getItemLayout={(_data, index) => ({ length: 40, offset: 40 * index, index })}
        initialNumToRender={10}
        inverted
        onViewableItemsChanged={({ viewableItems }) => {
          for (const token of viewableItems) {
            if (token.index !== null) console.log(token.item.name, token.section.letter);
          }
        }}
        onScroll={() =>
          list.current?.scrollToLocation({ sectionIndex: 1, itemIndex: 0, animated: true })
        }
      />
      <SectionList<Contact, Letter> ref={typed} sections={letters} renderItem={renderContact} />
      {/* @ts-expect-error the section headers decide what pins, as in React Native's types */}
      <SectionList sections={letters} renderItem={renderContact} stickyHeaderIndices={[0]} />
      {/* @ts-expect-error a section list has one column */}
      <SectionList sections={letters} renderItem={renderContact} numColumns={2} />
    </>
  );
}

// Renderers and data an app still types with React Native's own names.
const rnRender: RNSectionListRenderItem<Contact, Letter> = ({ item, section }) => (
  <Text>{`${section.letter} ${item.name}`}</Text>
);
const rnHeader = ({ section }: { section: RNSectionListData<Contact, Letter> }) => (
  <Text>{section.letter}</Text>
);
const countHeader = ({ section }: { section: SectionListData<Contact, Letter> }) => (
  <Text>{section.data.filter((contact) => contact.name !== '').length}</Text>
);
// biome-ignore lint/suspicious/noExplicitAny: an app that does not type its data
export const Mixed = ({ untyped }: { untyped: any }) => (
  <>
    <SectionList
      sections={letters}
      renderItem={rnRender}
      renderSectionHeader={rnHeader}
      renderSectionFooter={countHeader}
      onViewableItemsChanged={(info: { viewableItems: { item: Contact }[] }) =>
        console.log(info.viewableItems[0]?.item.name)
      }
    />
    <SectionList sections={untyped} renderItem={({ item }) => <Text>{item.name}</Text>} />
  </>
);

const styles = StyleSheet.create({
  item: { backgroundColor: '#f9c2ff', padding: 20, marginVertical: 8 },
  header: { fontSize: 32, backgroundColor: '#fff' },
  title: { fontSize: 24 },
});

const letterCell = (section: SectionHead<Letter>) => {
  'worklet';
  return cell.text(section.letter);
};

export const NativeContacts = () => (
  <SectionList<Contact, Letter>
    sections={letters}
    renderCell={(contact) => {
      'worklet';
      return cell.text(contact.name);
    }}
    renderSectionHeaderCell={letterCell}
    renderSectionFooterCell={(section) => {
      'worklet';
      // @ts-expect-error a native header or footer gets the section without its items
      return cell.text(`${section.data.length}`);
    }}
    onPress={({ item, index, section, id }) => {
      console.log(item.name, index + 1, section.data.length, id);
    }}
    onLongPress={({ item }) => console.log(item.name)}
    onSectionPress={({ section, part }) => {
      if (part === 'header') console.log(section.letter);
    }}
  />
);

export const NativeMenu = () => (
  <SectionList
    sections={DATA}
    renderCell={(dish) => cell.text(dish)}
    renderSectionHeaderCell={(section) => cell.text(section.title)}
  />
);
