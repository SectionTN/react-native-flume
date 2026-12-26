import { useMemo, useRef, useState } from 'react';
import {
  type GestureResponderEvent,
  SectionList as ReactNativeSectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  type CellNode,
  cell,
  type SectionHead,
  SectionList,
  type SectionListRef,
  type SectionPressInfo,
} from 'react-native-flume';
import { Chip } from '../Chip';

type Contact = { id: string; name: string; role: string; color: string };
type Letter = { key: string; title: string; data: Contact[] };
type Mode = 'worklet' | 'react' | 'SectionList';

const MODES: Mode[] = ['worklet', 'react', 'SectionList'];
const FIRST = [
  'Amal',
  'Bilel',
  'Chaima',
  'Dorra',
  'Elyes',
  'Farah',
  'Ghazi',
  'Hana',
  'Ines',
  'Jad',
];
const LAST =
  'Abidi Bouazizi Chebbi Dridi Essid Ferchichi Gharbi Hammami Idrissi Jaziri Karoui Labidi Mejri Nasri Oueslati Pires Queiroz Riahi Sassi Trabelsi Umar Viana Weslati Xavier Yahyaoui Zouari';
const ROLES = ['Design', 'Android', 'iOS', 'Backend', 'Support'];
const COLORS = ['#e4572e', '#17bebb', '#7a5cfa', '#2e9f5b', '#d6336c', '#f08c00'];
const LINE = { size: StyleSheet.hairlineWidth, color: '#c6c6c8', insetStart: 68 };

// A letter has 1 to 9 contacts, so headers follow each other at uneven steps.
function makeContacts(): Letter[] {
  return LAST.split(' ').map((last, l) => ({
    key: last.charAt(0),
    title: last.charAt(0),
    data: Array.from({ length: 1 + ((l * 5) % 9) }, (_, i) => makeContact(last, l * 7 + i)),
  }));
}

function makeContact(last: string, n: number): Contact {
  return {
    id: `${last}${n}`,
    name: `${FIRST[n % FIRST.length]} ${last}`,
    role: ROLES[n % ROLES.length] ?? '',
    color: COLORS[n % COLORS.length] ?? '',
  };
}

const contactCell = (contact: Contact): CellNode => {
  'worklet';
  return cell.view(
    {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: '#ffffff',
    },
    [
      cell.view(
        {
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: contact.color,
        },
        [cell.text(contact.name.charAt(0), { fontSize: 17, fontWeight: '600', color: '#ffffff' })],
      ),
      cell.view({ flex: 1 }, [
        cell.text(contact.name, { fontSize: 16, color: '#111111' }),
        cell.text(contact.role, { fontSize: 13, color: '#6b6b70' }),
      ]),
    ],
  );
};

const letterCell = (letter: SectionHead<Letter>): CellNode => {
  'worklet';
  return cell.view({ paddingHorizontal: 16, paddingVertical: 6, backgroundColor: '#f2f2f7' }, [
    cell.text(letter.title, { fontSize: 14, fontWeight: '700', color: '#3c3c43' }),
  ]);
};

function ContactRow({ contact }: { contact: Contact }) {
  return (
    <View style={styles.row}>
      <View style={[styles.avatar, { backgroundColor: contact.color }]}>
        <Text style={styles.initial}>{contact.name.charAt(0)}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.name}>{contact.name}</Text>
        <Text style={styles.role}>{contact.role}</Text>
      </View>
    </View>
  );
}

const renderContact = ({ item }: { item: Contact }) => <ContactRow contact={item} />;
const renderLetter = ({ section }: { section: { title: string } }) => (
  <View style={styles.letter}>
    <Text style={styles.letterText}>{section.title}</Text>
  </View>
);
const Line = () => <View style={styles.line} />;

// Only the letters that still have someone to show, all of them without a search.
function matching(letters: Letter[], search: string): Letter[] {
  const text = search.trim().toLowerCase();
  if (text === '') return letters;
  return letters
    .map((letter) => ({
      ...letter,
      data: letter.data.filter(({ name }) => name.toLowerCase().includes(text)),
    }))
    .filter((letter) => letter.data.length > 0);
}

export default function SectionsScreen() {
  const list = useRef<SectionListRef>(null);
  const reactNative = useRef<ReactNativeSectionList<Contact, Letter>>(null);
  const [mode, setMode] = useState<Mode>('worklet');
  const [letters, setLetters] = useState(makeContacts);
  const [status, setStatus] = useState('Drag along the letters');
  const [search, setSearch] = useState('');
  const [current, setCurrent] = useState('A');
  const [slides, setSlides] = useState(false);
  const shown = useMemo(() => matching(letters, search), [letters, search]);

  const jump = (sectionIndex: number, itemIndex = 0, animated = false) => {
    const to = { sectionIndex, itemIndex, animated };
    if (mode === 'SectionList') reactNative.current?.scrollToLocation(to);
    else list.current?.scrollToLocation(to);
  };
  // The first contact of the third letter comes, goes, or leaves its letter empty.
  const change = (next: (contacts: Contact[]) => Contact[]) =>
    setLetters((now) =>
      now.map((letter, i) => (i === 2 ? { ...letter, data: next(letter.data) } : letter)),
    );
  const added = useRef(100);

  const shared = {
    sections: shown,
    stickySectionHeadersEnabled: true,
    stickyHeaderHiddenOnScroll: slides,
    keyboardShouldPersistTaps: 'handled',
    style: { flex: 1 },
    ListHeaderComponent: (
      <View style={styles.search}>
        <TextInput
          accessibilityLabel="Search contacts"
          placeholder="Search"
          placeholderTextColor="#8e8e93"
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
          clearButtonMode="while-editing"
          style={styles.searchField}
        />
      </View>
    ),
    ListEmptyComponent: <Text style={styles.empty}>No contact with this name</Text>,
  } as const;
  return (
    <View style={{ flex: 1, backgroundColor: '#ffffff' }}>
      <View style={styles.chips}>
        <Chip
          title={mode}
          onPress={() =>
            setMode((now) => MODES[(MODES.indexOf(now) + 1) % MODES.length] ?? 'worklet')
          }
        />
        <Chip
          title="Add to C"
          onPress={() => change((all) => [makeContact('Chebbi', added.current++), ...all])}
        />
        <Chip title="Remove" onPress={() => change((all) => all.slice(1))} />
        <Chip title="Empty C" onPress={() => change(() => [])} />
        <Chip title="Drop A" onPress={() => setLetters((now) => now.slice(1))} />
        <Chip title="Reset" onPress={() => setLetters(makeContacts())} />
        <Chip title={slides ? 'Slides away' : 'Stays'} onPress={() => setSlides(!slides)} />
        <Chip
          title="Fourth of T"
          onPress={() =>
            jump(
              shown.findIndex((letter) => letter.title === 'T'),
              4,
              true,
            )
          }
        />
      </View>
      <Text style={styles.status}>{status}</Text>
      <View style={{ flex: 1, flexDirection: 'row' }}>
        {mode === 'worklet' ? (
          <SectionList<Contact, Letter>
            {...shared}
            ref={list}
            stickyListHeader
            onStickyHeaderChange={({ section }) => setCurrent(section.title)}
            renderCell={contactCell}
            renderSectionHeaderCell={letterCell}
            separator={LINE}
            onPress={({ item, index, section }) =>
              setStatus(`${item.name}, number ${index + 1} in ${section.title}`)
            }
            onSectionPress={({ section }: SectionPressInfo<Contact, Letter>) =>
              setStatus(`Letter ${section.title}`)
            }
          />
        ) : mode === 'react' ? (
          <SectionList<Contact, Letter>
            {...shared}
            ref={list}
            stickyListHeader
            onStickyHeaderChange={({ section }) => setCurrent(section.title)}
            renderItem={renderContact}
            renderSectionHeader={renderLetter}
            ItemSeparatorComponent={Line}
          />
        ) : (
          <ReactNativeSectionList<Contact, Letter>
            {...shared}
            ref={reactNative}
            keyExtractor={(contact) => contact.id}
            renderItem={renderContact}
            renderSectionHeader={renderLetter}
            ItemSeparatorComponent={Line}
            onScrollToIndexFailed={() =>
              setStatus('SectionList cannot scroll to a row it has not rendered')
            }
          />
        )}
        <Rail
          letters={shown}
          current={mode === 'SectionList' ? undefined : current}
          onLetter={jump}
        />
      </View>
    </View>
  );
}

// The letters down the side, with the one at the top of the list marked. A finger that moves over them scrolls the list
// to each one.
function Rail({
  letters,
  current,
  onLetter,
}: {
  letters: Letter[];
  current: string | undefined;
  onLetter: (index: number) => void;
}) {
  const height = useRef(1);
  const last = useRef(-1);
  const follow = (event: GestureResponderEvent) => {
    const at = Math.floor((event.nativeEvent.locationY / height.current) * letters.length);
    const index = Math.max(0, Math.min(letters.length - 1, at));
    if (index === last.current) return;
    last.current = index;
    onLetter(index);
  };
  return (
    <View
      accessibilityLabel="Letters"
      pointerEvents="box-only"
      onLayout={(event) => {
        height.current = event.nativeEvent.layout.height;
      }}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(event) => {
        last.current = -1;
        follow(event);
      }}
      onResponderMove={follow}
      style={styles.rail}
    >
      {letters.map((letter) => (
        <Text
          key={letter.key}
          style={[styles.railText, letter.title === current && styles.railCurrent]}
        >
          {letter.title}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, padding: 8 },
  status: { paddingHorizontal: 16, paddingBottom: 6, fontSize: 12, color: '#6b6b70' },
  search: { paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#ffffff' },
  searchField: {
    height: 38,
    paddingHorizontal: 12,
    paddingVertical: 0,
    borderRadius: 10,
    fontSize: 16,
    color: '#111111',
    backgroundColor: '#eeeef0',
  },
  empty: { padding: 32, textAlign: 'center', fontSize: 15, color: '#6b6b70' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: '#ffffff',
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: { fontSize: 17, fontWeight: '600', color: '#ffffff' },
  name: { fontSize: 16, color: '#111111' },
  role: { fontSize: 13, color: '#6b6b70' },
  letter: { paddingHorizontal: 16, paddingVertical: 6, backgroundColor: '#f2f2f7' },
  letterText: { fontSize: 14, fontWeight: '700', color: '#3c3c43' },
  line: { height: StyleSheet.hairlineWidth, marginLeft: 68, backgroundColor: '#c6c6c8' },
  rail: {
    width: 28,
    paddingVertical: 8,
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#ffffff',
  },
  railText: {
    minWidth: 16,
    borderRadius: 8,
    overflow: 'hidden',
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
    color: '#0066ff',
  },
  railCurrent: { color: '#ffffff', backgroundColor: '#0066ff' },
});
