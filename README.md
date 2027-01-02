# `react-native-flume`

[![npm](https://img.shields.io/npm/v/react-native-flume?style=flat-square)](https://www.npmjs.com/package/react-native-flume)
[![license](https://img.shields.io/npm/l/react-native-flume?style=flat-square&label=license)](https://github.com/SectionTN/react-native-flume/blob/main/LICENSE)

A native list for React Native. It's built on RecyclerView on Android and UICollectionView on iOS.

## Features

- Rows built on the UI thread from a worklet
- React rows through `renderItem`, or through `reactCells` next to worklet rows
- Most of FlatList's props, events and ref methods, under the same names ([migrating](#migrating-from-flatlist))
- Grids, sections, sticky headers, inverted lists and separators
- Keeps the visible rows in place when items load above them
- Pull to refresh, viewability and end reached events

## Installation

```sh
npm install react-native-flume react-native-worklets
cd ios && pod install
```

Apps that use React Native's Swift Package Manager integration run `npx react-native spm sync` from the project root instead of `pod install`, since Flume ships its own `Package.swift`. That path needs React Native 0.88+ and react-native-worklets 0.13+.

Add the worklets plugin to `babel.config.js`. Expo adds it for you.

```js title="babel.config.js"
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: ['react-native-worklets/plugin'],
};
```

Requirements:

- React Native 0.83+
- react-native-worklets 0.9+, in the version its [compatibility table](https://docs.swmansion.com/react-native-worklets/docs/guides/compatibility/) lists for your React Native
- iOS 15.1+
- Android 7.0+ (API 24)
- Expo: a development build (Expo Go isn't supported)

## Usage

The example uses `SafeAreaView` from `react-native-safe-area-context`, which new React Native apps already include:

```tsx
import { Alert } from 'react-native';
import { type CellNode, cell, Flume } from 'react-native-flume';
import { SafeAreaView } from 'react-native-safe-area-context';

type Contact = { id: string; name: string; phone: string };

const contacts: Contact[] = Array.from({ length: 1000 }, (_, i) => ({
  id: String(i),
  name: `Contact ${i}`,
  phone: `555 01${String(i % 100).padStart(2, '0')}`,
}));

function contactCell(item: Contact): CellNode {
  'worklet';
  return cell.view({ flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12 }, [
    cell.view({ flex: 1 }, [
      cell.text(item.name, { fontSize: 16, fontWeight: '600', color: '#111111' }),
      cell.text(item.phone, { fontSize: 14, color: '#666666' }),
    ]),
    cell.pressable({ id: 'call', padding: 8 }, [cell.text('Call', { color: '#0066ff' })]),
  ]);
}

export default function App() {
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <Flume
        data={contacts}
        renderCell={contactCell}
        onPress={({ item, id }) => Alert.alert(id ?? 'row', item.name)}
        style={{ flex: 1, backgroundColor: '#ffffff' }}
      />
    </SafeAreaView>
  );
}
```

## API

### Props

Data and rows:

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `data` | `readonly T[] \| null` | Required | Sets the items the list shows. `null` and `undefined` show an empty list. |
| `renderCell` | `(item, index) => CellNode` | | Builds each row from a worklet that returns [cell nodes](#cells). |
| `renderItem` | `({ item, index, separators, target, extraData, data, type }) => ReactNode` | | Renders each row with React when `renderCell` isn't set. `separators.highlight()` highlights the separators above and below the row, as on FlatList. |
| `nativeRows` | `boolean` | `false` | Draws the rows of `renderItem` [as cells](#react-rows-as-cells) where it can. It's experimental, and it does nothing with `renderCell`, `reactCells`, `ListItemComponent` or `CellRendererComponent`. |
| `ListItemComponent` | `ComponentType \| ReactElement` | | Renders each row as `renderItem` does, and replaces it when both are set. |
| `CellRendererComponent` | `ComponentType<CellRendererProps>` | | Wraps each React row and its separator in your own component, which gets `cellKey`, `index`, `item`, `style` and `children`. |
| `renderSeparatorCell` | `({ leadingItem, trailingItem }) => CellNode \| null` | | Builds the separator under each worklet row from a worklet. `trailingItem` is `undefined` when the next row is a React row, and `null` draws no separator. |
| `reactCells` | `Record<string, ReactCell<T>>` | | Renders the item types it names as React elements, in place of `renderCell`. |
| `keyExtractor` | `(item, index) => string` | `item.key`, then `item.id`, then the index | Returns a unique key for each item. |
| `getItemType` | `(item, index) => string \| number` | `'default'` | Returns each item's type. Rows are reused within a type, and `reactCells` picks a renderer by it. A number counts as its text, so `1` and `'1'` are one type. |
| `extraData` | `unknown` | | Re-renders the React rows when it changes. |
| `itemAnimations` | `boolean` | `true` | Animates rows that are added, removed or moved when `data` changes. |
| `onPress` | `({ item, index, id }) => void` | | Called when a worklet row or a `cell.pressable` is tapped. `id` is the pressable's `id`, or `undefined` for the row. |
| `onLongPress` | `({ item, index, id }) => void` | | Called when a worklet row or a `cell.pressable` is touched and held. |
| `onPressIn` | `({ item, index, id }) => void` | | Called when a finger goes down on a `cell.pressable`, or on a worklet row of a list with `onPress` or `onLongPress`. |
| `onPressOut` | `({ item, index, id }) => void` | | Called when the finger lets go or leaves. It comes before `onPress`, or after it when the finger was down for less than 130 ms. |

Layout:

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `horizontal` | `boolean` | `false` | Scrolls the list sideways. The first item is on the right in a right-to-left app, as on FlatList. |
| `numColumns` | `number` | `1` | Lays the rows out in a grid with this many columns. It works on vertical lists only. |
| `masonry` | `boolean` | `false` | Lets the items of a grid keep their own height and puts each one under the shortest column. An item stays in its column while it is on screen. Changes above the screen, such as items that load after a jump or new ones at the top, do not move a column on it, unless the top of the list or a full-width item is only a few items above the screen. They can move an item that is off screen to another column. With `optimizeItemArrangement={false}` they can move a column, so pass `getFixedItemSize` if you know the heights of your items. It needs `numColumns` above 1, and it draws no separators. |
| `optimizeItemArrangement` | `boolean` | `true` | Set it to `false` to give the items of a `masonry` list to the columns in turn, from left to right. |
| `overrideItemLayout` | `(layout, item, index, maxColumns, extraData) => void` | | Makes an item of a grid wider when it sets `layout.span` to a number of columns. It runs once for each item when `data`, `extraData`, `numColumns` or the function changes, so define the function outside your component or wrap it in `useCallback`. |
| `columnWrapperStyle` | `StyleProp<ViewStyle>` | | Sets the gaps between a grid's columns and rows and its horizontal padding. `gap` spaces the columns, and in a `masonry` list the items of a column too. Other style keys are ignored. |
| `inverted` | `boolean` | `false` | Flips the list so the first item shows at the bottom, as in a chat. The padding in the scroll direction flips with it, as on FlatList: `paddingTop` shows below the first item, and a horizontal list shows `paddingLeft` at the right. |
| `contentContainerStyle` | `StyleProp<ViewStyle>` | | Sets the padding, the gaps between rows and the background behind them. `flexGrow` with `justifyContent` places short content, as on FlatList. Other style keys are ignored. |
| `alignItemsAtEnd` | `boolean` | `false` | Places content shorter than the list at its end, as on LegendList. A `contentContainerStyle` with `flexGrow` and its own `justifyContent` places it instead. |
| `ItemSeparatorComponent` | `ComponentType \| ReactElement` | | Renders a component between React rows, with `leadingItem`, `trailingItem` and `highlighted` as props. Worklet rows take `renderSeparatorCell` instead. |
| `separator` | `{ size, color?, insetStart?, insetEnd? }` | | Adds a line `size` dp thick between rows, inset from the start and end edges. |
| `stickyHeaderIndices` | `readonly number[]` | | Pins the items at these indices to the top while their section scrolls. |
| `stickyListHeader` | `boolean` | `false` | Keeps `ListHeaderComponent` at the top once the rows scroll past it. Rows pinned by `stickyHeaderIndices` stop under it. It does nothing in an inverted list. |
| `stickyHeaderHiddenOnScroll` | `boolean` | `false` | Slides the pinned headers away as the user scrolls down and brings them back on the way up. They stay while an input in them has the focus. It does nothing in an inverted list. |
| `stickyHeaderConfig` | `{ offset?: number }` | | Pins the headers `offset` dp below the start of the list, for example under a navigation bar that lets the rows show through. |
| `ListHeaderComponent` | `ComponentType \| ReactElement` | | Renders a row before the first item. |
| `ListFooterComponent` | `ComponentType \| ReactElement` | | Renders a row after the last item. |
| `ListEmptyComponent` | `ComponentType \| ReactElement` | | Renders in place of the rows while `data` is empty, filling the list. |
| `ListHeaderComponentStyle` | `StyleProp<ViewStyle>` | | Styles the view that wraps the header. |
| `ListFooterComponentStyle` | `StyleProp<ViewStyle>` | | Styles the view that wraps the footer. |
| `ListEmptyComponentStyle` | `StyleProp<ViewStyle>` | | Styles the view that wraps the empty component. |
| `estimatedItemSize` | `number` | The mean of the measured rows, 50 before the first | Sets the length in dp that a row takes until it's measured. |
| `getItemLayout` | `(data, index) => { length, offset, index }` | | Tells the list how long your rows are, as on FlatList, so the scroll bar and `scrollToOffset` count with the real lengths before the rows render. The rows can differ. A row that renders at another length keeps its own. `estimatedItemSize` and `getFixedItemSize` win over it. |
| `getFixedItemSize` | `(item, index, type) => number \| undefined` | | Tells the list how long one row is in dp, as on LegendList, for the same reasons. Return `undefined` for a row the list should measure. It runs once for each item when `data`, `getItemType` or the function changes. |
| `drawDistance` | `number` | One screen | Sets how far past the screen edges, in dp, rows are prepared ahead of scrolling. |
| `initialScrollIndex` | `number \| { index, viewPosition?, viewOffset? }` | | Opens the list at this item. The object form places it as FlatList's `scrollToIndex` does: `viewPosition` 0 puts the item at the top, 0.5 in the middle and 1 at the bottom, and `viewOffset` moves it down by that many dp. An index of 0 with no `viewPosition` or `viewOffset` leaves the list at the start, with the padding before the first item in view, as on FlatList. |
| `initialScrollIndexParams` | `{ viewOffset? }` | | Moves the item that `initialScrollIndex` opens on up by `viewOffset` dp, as on FlashList. |
| `initialScrollAtEnd` | `boolean` | `false` | Opens the list at the end of its content, with the footer and the end padding shown, as on LegendList. It wins over `contentOffset` and `initialScrollIndex`. |
| `initialScrollOffset` | `number` | | Moves the item that a number `initialScrollIndex` opens on down by this many dp, as on LegendList. Without `initialScrollIndex`, it opens the list at this offset in dp. |
| `contentOffset` | `{ x, y }` | | Opens the list at this offset in dp from its start, `x` for a horizontal list and `y` otherwise, before any `initialScrollIndex`, as FlatList does. An offset past the content opens the list at its end. When the value changes after the list opened, the list moves there at once, as a ScrollView does. Rows the list has not measured yet count at the length `getItemLayout` or `getFixedItemSize` gives them, or at `estimatedItemSize`. |
| `maintainVisibleContentPosition` | `boolean \| MaintainVisibleContentPosition` | On | Keeps the visible rows in place when items are added above them. Pass `false` to turn it off. |
| `maintainScrollAtEnd` | `boolean \| { animated?, on? }` | `false` | Keeps the list at its bottom when items arrive or grow, a footer appears or the keyboard opens, as on LegendList. It stops when the user scrolls away and starts again when they come back. `animated` animates the scroll to new items. `on` follows only the changes you set to `true`: `dataChange`, `dataAppend`, `footerLayout`, `itemLayout` and `layout`. A new item also counts as `itemLayout`. |
| `maintainScrollAtEndThreshold` | `number` | `0.1` | Sets how close to the bottom, in screens, a list counts as resting there for `maintainScrollAtEnd`. |

`maintainVisibleContentPosition` takes these options:

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `disabled` | `boolean` | `false` | Turns the behavior off. |
| `autoscrollToTopThreshold` | `number` | | Scrolls to new items at the top when the list is within this many points of the top. In an inverted list it counts from the first item, at the bottom of the screen, and keeps the list there as `autoscrollToBottomThreshold` does. |
| `autoscrollToBottomThreshold` | `number` | | Keeps the list at its bottom when items arrive or grow, while it's within this many screens of the bottom. `maintainScrollAtEnd` wins over it. |
| `animateAutoScrollToBottom` | `boolean` | `true` | Animates the scroll to new items at the bottom. |
| `startRenderingFromBottom` | `boolean` | `false` | Opens the list at its last item. |

Scrolling:

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `onScroll` | `(event) => void` | | Called while the list scrolls, with the ScrollView event. In a horizontal list that starts on the right, `contentOffset.x` counts from the left, as on FlatList. |
| `onContentSizeChange` | `(width, height) => void` | | Called with the width and height of the list's content when they change, and once when the list first lays out. `onScroll` reports the same size in `contentSize`. |
| `scrollEventThrottle` | `number` | `16` | Sets the minimum time in ms between two `onScroll` calls. |
| `onScrollBeginDrag` | `(event) => void` | | Called when the user starts dragging the list. |
| `onScrollEndDrag` | `(event) => void` | | Called when the user lifts their finger. |
| `onMomentumScrollBegin` | `(event) => void` | | Called when the list starts gliding after a fling. |
| `onMomentumScrollEnd` | `(event) => void` | | Called when the list stops gliding. |
| `onChangeStickyIndex` | `(current, previous) => void` | | Called when another item pins to the top, with its index and the index before it, as on FlashList. An index is `-1` when nothing is pinned. |
| `onStickyHeaderChange` | `({ index, item }) => void` | | Called with the item that pins to the top when it changes, as on LegendList. |
| `onFirstVisibleItemChanged` | `({ index, item, key }) => void` | | Called when another row becomes the first one in view, or gets another index, as on LegendList. It is also called once when the list first shows. A row counts as soon as a part of it is in view. |
| `onLoad` | `({ elapsedTimeInMs }) => void` | | Called once, when every row in view has its content. A list without data calls it when it first shows, so keep your skeleton until the data is there too. `elapsedTimeInMs` is the time since the list first rendered. |
| `onScrollToTop` | `(event) => void` | | Called on iOS when the list reaches its top after the user taps the status bar. |
| `scrollsToTop` | `boolean` | `true` when vertical | Scrolls the list to its top on iOS when the user taps the status bar. |
| `scrollEnabled` | `boolean` | `true` | Lets the user scroll the list. |
| `decelerationRate` | `'normal' \| 'fast' \| number` | `'normal'` | Sets how quickly the list slows down after a fling. |
| `pagingEnabled` | `boolean` | `false` | Turns one page per swipe. A page is as long as the list, or one row when `snapToAlignment` is set. The other `snapTo` props win over it. |
| `snapToInterval` | `number` | | Stops the list at every multiple of this many dp. |
| `snapToOffsets` | `number[]` | | Stops the list at these offsets in dp, counted as `scrollToOffset` counts them. |
| `snapToIndices` | `number[]` | | Stops the list at the items with these indices, as on LegendList. |
| `snapToAlignment` | `'start' \| 'center' \| 'end'` | | Sets where a row or an interval stops in the list, which is at its start when you leave it out. It works with `pagingEnabled`, `snapToInterval` and `snapToIndices`. A row longer than the list still scrolls freely to its end. |
| `snapToStart` | `boolean` | `true` | Lets the list also stop at its start. Pass `false` to scroll freely before the first of your `snapToOffsets` or `snapToIndices`. |
| `snapToEnd` | `boolean` | `true` | Lets the list also stop at its end. Pass `false` to scroll freely after the last of your `snapToOffsets` or `snapToIndices`. |
| `disableIntervalMomentum` | `boolean` | `false` | Stops the list at the next snap point, however hard the swipe is. |
| `showsVerticalScrollIndicator` | `boolean` | `true` | Shows the vertical scroll bar. |
| `showsHorizontalScrollIndicator` | `boolean` | `true` | Shows the horizontal scroll bar. |
| `persistentScrollbar` | `boolean` | `false` | Keeps the scroll bar on screen on Android instead of fading it out. |
| `fadingEdgeLength` | `number \| { start, end }` | `0` | Fades the rows out over this many dp at the start and the end of the list. Android only. |
| `endFillColor` | `ColorValue` | | Fills the space below the rows when they are shorter than the list. Android only. |
| `scrollsChildToFocus` | `boolean` | `true` | Scrolls to an input when it takes the focus. Android only. |
| `indicatorStyle` | `'default' \| 'black' \| 'white'` | `'default'` | Sets the color of the scroll bars on iOS. |
| `keyboardDismissMode` | `'none' \| 'on-drag' \| 'interactive'` | `'none'` | Sets whether dragging the list hides the keyboard. `'interactive'` works on iOS only. |
| `keyboardShouldPersistTaps` | `'always' \| 'never' \| 'handled'` | `'never'` | Sets whether the keyboard stays up when the user taps the list, as on ScrollView. |
| `onKeyboardWillShow`, `onKeyboardDidShow`, `onKeyboardWillHide`, `onKeyboardDidHide` | `(event) => void` | | Called with React Native's `Keyboard` events of the same names, as on ScrollView. |
| `nestedScrollEnabled` | `boolean` | `false` | Lets the list scroll inside another scrolling view on Android. |
| `overScrollMode` | `'auto' \| 'always' \| 'never'` | `'auto'` | Sets when Android shows the overscroll effect at the ends of the list. |
| `bounces` | `boolean` | `true` | Bounces the list past its ends on iOS. |
| `alwaysBounceVertical` | `boolean` | `true` when vertical | Bounces the list on iOS even when its content is shorter than the list. |
| `alwaysBounceHorizontal` | `boolean` | `true` when horizontal | Bounces a horizontal list on iOS even when its content is narrower than the list. |
| `directionalLockEnabled` | `boolean` | `false` | Keeps a drag on iOS to the direction it started in. |
| `canCancelContentTouches` | `boolean` | `true` | Lets a drag on iOS cancel the touches of native controls inside the rows, as on ScrollView. |
| `scrollToOverflowEnabled` | `boolean` | `false` | Lets `scrollToOffset` scroll past the ends of the content on iOS. |
| `contentInset` | `Insets` | | Adds space around the content on iOS. In an inverted list, `top` is next to the first item, as on FlatList. |
| `scrollIndicatorInsets` | `Insets` | | Insets the scroll bars on iOS. |
| `automaticallyAdjustsScrollIndicatorInsets` | `boolean` | `true` | Insets the scroll bars on iOS for the safe area. |
| `automaticallyAdjustKeyboardInsets` | `boolean` | `false` | Ends the list above the keyboard on iOS and keeps the input being typed in on screen. |
| `contentInsetAdjustmentBehavior` | `'automatic' \| 'scrollableAxes' \| 'never' \| 'always'` | `'never'` | Sets how iOS insets the content for the safe area. |

Visibility, loading and refresh:

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `onViewableItemsChanged` | `({ viewableItems, changed }) => void` | | Called when items come into view or leave it. |
| `viewabilityConfig` | `ViewabilityConfig` | | Sets when an item counts as visible, with FlatList's options. |
| `viewabilityConfigCallbackPairs` | `{ viewabilityConfig, onViewableItemsChanged }[]` | | Calls each `onViewableItemsChanged` by its own `viewabilityConfig`. The list's own `onViewableItemsChanged` keeps working next to them, and the pairs can change at any time. |
| `onEndReached` | `({ distanceFromEnd }) => void` | | Called when the end of the list comes within `onEndReachedThreshold`. |
| `onEndReachedThreshold` | `number` | `2` | Sets the distance from the end, in screens, that calls `onEndReached`. |
| `onStartReached` | `({ distanceFromStart }) => void` | | Called when the start of the list comes within `onStartReachedThreshold`. |
| `onStartReachedThreshold` | `number` | `2` | Sets the distance from the start, in screens, that calls `onStartReached`. |
| `onRefresh` | `() => void` | | Adds pull to refresh and is called when the user pulls. |
| `refreshing` | `boolean` | `false` | Shows the refresh spinner while it's `true`. |
| `refreshControl` | `ReactElement \| { tintColor?, colors?, progressViewOffset? }` | | Takes a `RefreshControl` element, as on FlatList, or only the spinner style. `tintColor` works on iOS and `colors` on Android. Flume ignores an element's `title`, `titleColor`, `size` and `progressBackgroundColor`. |
| `renderScrollComponent` | `(props) => ReactElement` | | Wraps the list in the scroll component of another library, such as `KeyboardChatScrollView`. See [Keyboard and bottom sheets](#keyboard-and-bottom-sheets). |
| `progressViewOffset` | `number` | `0` | Moves the refresh spinner down by this many dp, as on FlatList. |

The list view:

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `style` | `StyleProp<ViewStyle>` | | Styles the list's own view. |
| `onLayout` | `(event) => void` | | Called when the list's size or position changes. |
| `testID` | `string` | | Sets the ID that tests find the list by. |
| `accessibilityLabel` | `string` | | Sets the label that screen readers read for the list. |
| `scrollViewRef`, `refScrollView` | `Ref` | | Gets the object `getScrollResponder()` returns, for code written for FlashList's `scrollViewRef` or LegendList's `refScrollView`. |

### Cells

`renderCell` is a worklet that returns a tree of cell nodes. Styles take React Native's names and meanings, and `CellStyle` lists every key.

You can write `renderCell` inline. The rows are built again only when its code or a value it captures changes. The root node ignores `margin`, so put the spacing on a child or in the list's gaps.

| Builder | Description |
| --- | --- |
| `cell.view(style?, children?, options?)` | Returns a box that lays out its children with flexbox. A child can be `null` or `false`, so a condition such as `sold && cell.text('Sold')` works as in React. |
| `cell.text(text, style?, options?)` | Returns a text that follows the system font size, up to `maxFontSizeMultiplier` in the options, or not at all with `allowFontScaling` set to `false`. `text` is a string or a number, or an array when some words look different or are links. |
| `cell.image({ source, resizeMode?, tintColor?, ...style })` | Returns an image loaded from `source`, which is a URL, `{ uri, headers }`, or an image of the app from `require`. Call `require` outside `renderCell`, because it does not work inside a worklet. An image takes the size of its source where the style gives none: its own for an image of the app, or the `width` and `height` next to `uri`. |
| `cell.pressable({ id, pressedOpacity?, hitSlop?, pressRetentionOffset?, delayPressIn?, delayLongPress?, android_ripple?, ...style }, children?)` | Returns a box that calls `onPress` and `onLongPress` with its `id` and fades to `pressedOpacity` (0.7) while pressed. `hitSlop` lets it take touches that many dp past its edges, inside its row. It is a number, or `{ top, right, bottom, left }`. Once a finger is down, the press goes on until it is 20 dp further away, or 30 dp below, and `pressRetentionOffset` changes that distance. `delayPressIn` (0) and `delayLongPress` (500) set how many milliseconds pass before `onPressIn` and `onLongPress`. `android_ripple` shows a ripple on Android in place of the fade. It takes the keys of React Native's `Pressable`, and the ripple follows the box's rounded corners. |
| `cell.native(name, props?, style?)` | Returns a native view that another library registered with React Native, such as a Lottie animation or an Expo gradient. See [Native views](#native-views). |
| `cell.react(part, style?, children?)` | Returns a box that shows a React component, where `part` is what `cellPart(Component)` returned. See [React parts](#react-parts). |
| `cell.spacer(size?)` | Returns an empty box `size` dp long, or one that fills the free space when `size` is left out. |

To make a word bold or give it another color, pass an array with a `cell.text` for that word. It keeps the font, size and color of the text around it unless its own style changes them:

```tsx
cell.text(
  [cell.text(like.name, { fontWeight: '700' }), ' liked your post'],
  { fontSize: 16, color: '#111111' }
);
```

To make a word a link, such as a mention, give its `cell.text` an `id`. Tapping the word calls the list's `onPress` with that `id`, and tapping next to it presses the row:

```tsx
cell.text(['Thanks ', cell.text('@sam', { color: '#0066ff' }, { id: 'sam' })]);
```

On iOS, a link turns gray while it is pressed, as in React Native. To keep its look, add `suppressHighlighting: true` next to the `id`.

### Accessibility

Screen readers read the texts of a row, and a `cell.pressable` as a button. To say more, a cell takes React Native's `accessibilityLabel`, `accessibilityRole`, `accessibilityHint`, `accessibilityState` and `accessible`, and `testID` for tests. On iOS, `accessibilityIgnoresInvertColors` keeps the colors of a photo when Smart Invert is on:

```tsx
cell.pressable(
  {
    id: 'done',
    padding: 8,
    accessibilityRole: 'checkbox',
    accessibilityLabel: 'Done',
    accessibilityState: { checked: task.done },
  },
  [cell.text(task.done ? 'Done' : 'To do')]
);
```

`cell.pressable` and `cell.image` take them with their other props. `cell.view` and `cell.text` take them as options, the last argument:

```tsx
cell.text('12', { fontSize: 14 }, { accessibilityLabel: '12 likes' });
```

### React parts

`cell.react` shows a React component inside a worklet row, such as a like button with its own state. The rest of the row still draws without React.

```tsx
import { useState } from 'react';
import { Button } from 'react-native';
import { type CellPartProps, cell, cellPart, Flume } from 'react-native-flume';

type Post = { id: string; title: string };

function Like({ item }: CellPartProps<Post>) {
  const [liked, setLiked] = useState(false);
  return (
    <Button
      title={liked ? 'Liked' : 'Like'}
      accessibilityLabel={`Like ${item.title}`}
      onPress={() => setLiked(!liked)}
    />
  );
}

const LikePart = cellPart(Like);

export function Feed({ posts }: { posts: Post[] }) {
  return (
    <Flume
      data={posts}
      keyExtractor={(post) => post.id}
      renderCell={(post) => {
        'worklet';
        return cell.view({ flexDirection: 'row', alignItems: 'center', padding: 16 }, [
          cell.text(post.title, { flex: 1 }),
          cell.react(LikePart, { width: 88, height: 40 }, [
            cell.view({ flex: 1, borderRadius: 8, backgroundColor: '#e9ecef' }),
          ]),
        ]);
      }}
      style={{ flex: 1, backgroundColor: '#ffffff' }}
    />
  );
}
```

- The component gets the row's `item`, its `index` and the list's `extraData`, typed as `CellPartProps`. Pass anything else it needs from your screen through `extraData` or a React context.
- In a [`SectionList`](#sectionlist) the component also gets the `section`. Type its props as `SectionCellPartProps`, where `item` and `index` can be missing, because a part of a section's header or footer doesn't get them.
- The component doesn't set the size of its box, so give the box a width and a height in `style`.
- The children show until React has rendered the component. A fast scroll can bring a row into view before that, and nothing in the row moves when the component appears.
- A tap on the component goes to the component. A tap next to it, inside its box, presses the row.
- On iOS, VoiceOver reads a `cell.pressable` as one element, so it can't reach a part inside it. React Native's `Pressable` does the same with a button inside it.
- Call `cellPart` next to the component, outside the one that renders the list. A component created on every render starts over each time.
- The component unmounts when its row is far out of view, so keep state that has to last in your data. On Android, a pinned row is a second copy of the row, and its parts have their own state.

### React rows as cells

`nativeRows` draws the rows of a normal `renderItem` as cells. The rows next to the screen are ready before the user scrolls to them, so they show even while JavaScript is busy.

```tsx
<Flume data={posts} nativeRows renderItem={({ item }) => <PostRow post={item} />} />
```

State, effects, contexts and presses inside a row work the same as in a React row. A row stays a React row when it holds something a cell can't draw, such as a text input, a switch or a view that Reanimated moves. In development, the console says what kept a row from being a cell.

React DevTools doesn't list the components inside these rows, and `StrictMode` doesn't render them twice.

### Native views

`cell.native` shows another library's native view in a worklet row, without React.

```tsx
import { cell, type CellNode } from 'react-native-flume';
import heart from './heart.json';

const animation = JSON.stringify(heart);

function postCell(post: { title: string }): CellNode {
  'worklet';
  return cell.view({ flexDirection: 'row', gap: 12, padding: 16 }, [
    cell.native(
      'LottieAnimationView',
      { sourceJson: animation, autoPlay: true, loop: true, speed: 1 },
      { width: 40, height: 40 },
    ),
    cell.text(post.title),
  ]);
}
```

- The name is the one the library passes to `codegenNativeComponent` or `requireNativeComponent`.
- For an Expo module, the name is the one it passes to `requireNativeView` or `requireNativeViewManager`, such as `ExpoLinearGradient`. When it passes two, join them with an underscore, as in `ExpoBlur_ExpoBlurView`.
- The props are the ones the native side receives, and they can differ from the React component's. `LottieView` turns its `source` into `sourceJson`, for example. The library's `NativeComponent` file lists them.
- The defaults of the React component don't apply, so pass every prop the view needs. Without `speed: 1`, for example, a Lottie animation doesn't play on iOS.
- Colors are numbers. Call React Native's `processColor('red')` outside the worklet and use the result in it.
- The view doesn't size itself, so give it a width and a height in `style`.
- The view is for display. It doesn't send events, and tapping it presses the row. For a view people interact with, use a [React part](#react-parts).
- When rows show different native views, return a different type for each from `getItemType`. The list then reuses each view instead of making a new one.
- On iOS, the library's view has to support the New Architecture.
- Views from `@expo/ui` don't show, because they only draw inside its `Host`.

If no library registered the name, the row shows an empty box and you get a warning.

### Keyboard and bottom sheets

`KeyboardChatScrollView` from [react-native-keyboard-controller](https://github.com/kirillzyusko/react-native-keyboard-controller) moves the messages of a chat together with the keyboard. Return it from `renderScrollComponent`:

```tsx
import { Flume } from 'react-native-flume';
import { KeyboardChatScrollView } from 'react-native-keyboard-controller';

export function Chat({ messages }: { messages: Message[] }) {
  return (
    <Flume
      inverted
      data={messages}
      renderItem={({ item }) => <MessageRow message={item} />}
      renderScrollComponent={(props) => <KeyboardChatScrollView {...props} />}
    />
  );
}
```

The `props` include a `ScrollViewComponent`, which is the list itself. Your component has to render it, as `KeyboardChatScrollView` does. Otherwise the list shows without your component and you get a warning.

For a list in a bottom sheet from [@gorhom/bottom-sheet](https://github.com/gorhom/react-native-bottom-sheet), wrap `Flume` once, outside your components:

```tsx
import {
  createBottomSheetScrollableComponent,
  SCROLLABLE_TYPE,
} from '@gorhom/bottom-sheet';
import { Flume } from 'react-native-flume';
import Animated from 'react-native-reanimated';

export const BottomSheetFlume = createBottomSheetScrollableComponent(
  SCROLLABLE_TYPE.FLATLIST,
  Animated.createAnimatedComponent(Flume),
) as typeof Flume;
```

Then use `BottomSheetFlume` inside a `BottomSheet`. It takes the same props as `Flume`.

### Methods

The scroll methods animate unless `animated` is `false`. Each returns a Promise that resolves when the list comes to rest, or when a drag, a newer scroll or an unmount stops the scroll first. It never rejects. Type the ref as `useRef<FlumeRef<Item>>(null)` to await them.

| Method | Description |
| --- | --- |
| `scrollToIndex({ index, animated?, viewPosition?, viewOffset? })` | Scrolls to the item at `index`. A `viewPosition` of 0 puts it at the top, 0.5 in the middle and 1 at the bottom. |
| `scrollToItem({ item, animated?, viewPosition?, viewOffset? })` | Scrolls to `item`, found in `data` by reference. It resolves at once when `item` isn't in `data`. |
| `scrollToOffset({ offset, animated? })` | Scrolls to `offset` dp from the start of the content. |
| `scrollToTop({ animated? })` | Scrolls to the start of the list. |
| `scrollToEnd({ animated? })` | Scrolls to the end of the list. |
| `scrollIndexIntoView({ index, animated?, viewOffset? })` | Scrolls the item at `index` fully into view at the nearest edge, and leaves the list where it is when the item is already in view. |
| `scrollToKey({ key, animated?, viewPosition?, viewOffset? })` | Scrolls to the row with this key, as on LegendList. When new data moves the row on the way, the list still ends on it. It resolves at once when no row has the key. |
| `scrollItemIntoView({ item, animated?, viewOffset? })` | Scrolls `item` fully into view as `scrollIndexIntoView` does. |
| `flashScrollIndicators()` | Shows the scroll bars for a moment. |
| `cancelScroll()` | Stops a scroll or a fling where the list is, and resolves the Promise of the scroll method that started it. |
| `getLayout(index)` | Returns the row's `x`, `y`, `width` and `height` in dp, counted from where the first row starts. It returns `undefined` before the first layout and for an index out of range. A row that hasn't rendered yet has the length the list expects, here and in `getState()`. |
| `getFirstVisibleIndex()`, `computeVisibleIndices()` | Returns the first row in view, or the first and the last one as `{ startIndex, endIndex }`. The index is -1 when no row is in view. |
| `getAbsoluteLastScrollOffset()`, `getFirstItemOffset()` | Returns how far the list has scrolled from its start in dp, or where its first row starts after the padding and the header. |
| `getWindowSize()`, `getChildContainerDimensions()` | Returns the `width` and `height` of the list, or of all its rows together, without the padding. |
| `getState()` | Returns what the list shows at this moment, as on LegendList. New data shows a moment after you set it, and until then `data` is the one on screen, so `data[start]` is always the first row in view. The fields are `data`, `start`, `end`, `scroll`, `scrollLength`, `contentLength`, `distanceFromEnd`, `isAtStart` and `isAtEnd`, with the functions `indexByKey`, `positionAtIndex`, `positionByKey` and `sizeAtIndex`. |
| `recordInteraction()` | Starts reporting viewable items when `viewabilityConfig` sets `waitForInteraction`, as if the user had scrolled. |
| `setNativeProps(props)` | Sets props such as `scrollEnabled` on the native list view without a render. |
| `getScrollResponder()` | Returns an object with ScrollView's `scrollTo`, `scrollToEnd`, `flashScrollIndicators`, `getScrollableNode` and `getNativeScrollRef`. |
| `getNativeScrollRef()` | Returns the native list view, which also has the scroll methods of `getScrollResponder()`. |
| `getScrollableNode()` | Returns the native list view. |
| `getAnimatableRef()` | Returns the native list view for Animated and Reanimated. |

### `SectionList`

`SectionList` shows items grouped in sections and takes the props of React Native's `SectionList` under the same names. Worklets can build its items, headers and footers:

```tsx
import { type CellNode, cell, type SectionHead, SectionList } from 'react-native-flume';

type City = { id: string; name: string };
type Country = { title: string; data: City[] };

const countries: Country[] = [
  { title: 'Tunisia', data: ['Sfax', 'Sousse', 'Tunis'].map((name) => ({ id: name, name })) },
  { title: 'Türkiye', data: ['Ankara', 'Istanbul', 'Izmir'].map((name) => ({ id: name, name })) },
];

function cityCell(city: City): CellNode {
  'worklet';
  return cell.view({ padding: 16 }, [cell.text(city.name, { fontSize: 16 })]);
}

function countryCell(country: SectionHead<Country>): CellNode {
  'worklet';
  return cell.view({ paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#eeeeee' }, [
    cell.text(country.title, { fontWeight: '700' }),
  ]);
}

export function Cities() {
  return (
    <SectionList
      sections={countries}
      renderCell={cityCell}
      renderSectionHeaderCell={countryCell}
      stickySectionHeadersEnabled
      style={{ flex: 1, backgroundColor: '#ffffff' }}
    />
  );
}
```

It takes the [props](#props) of `Flume`, except the ones that count or name the rows of a flat list, such as `numColumns` and `stickyHeaderIndices`. These are its own:

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `sections` | `readonly SectionListData<Item, Section>[]` | Required | Sets the sections, each with its items in `data`. A section can have its own `key`, `renderItem`, `ItemSeparatorComponent` and `keyExtractor`. |
| `renderItem` | `({ item, index, section, separators }) => ReactNode` | | Renders each item with React when `renderCell` isn't set. `index` counts from the start of the section. |
| `renderSectionHeader` | `({ section }) => ReactNode` | | Renders a header above the items of each section. |
| `renderSectionFooter` | `({ section }) => ReactNode` | | Renders a footer below the items of each section. |
| `renderCell` | `(item) => CellNode` | | Builds each item from a worklet that returns [cell nodes](#cells). |
| `renderSectionHeaderCell` | `(section) => CellNode` | | Builds each header from a worklet, which gets the section without its `data`, functions and React elements. |
| `renderSectionFooterCell` | `(section) => CellNode` | | Builds each footer from a worklet, which gets the same as `renderSectionHeaderCell`. |
| `onPress` | `({ item, index, section, id }) => void` | | Called when an item built by `renderCell` or a `cell.pressable` in it is tapped. |
| `onLongPress` | `({ item, index, section, id }) => void` | | Called when an item built by `renderCell` or a `cell.pressable` in it is touched and held. |
| `onPressIn` | `({ item, index, section, id }) => void` | | Called when a finger goes down on a `cell.pressable` in an item, or on an item of a list with `onPress` or `onLongPress`. |
| `onPressOut` | `({ item, index, section, id }) => void` | | Called when the finger lets go or leaves. It comes before `onPress`, or after it when the finger was down for less than 130 ms. |
| `onStickyHeaderChange` | `({ section, index }) => void` | | Called with the section whose header pins to the top when it changes, and its index in `sections`. |
| `onSectionPress` | `({ section, part, id }) => void` | | Called when a header or a footer built by a worklet is tapped. `part` is `'header'` or `'footer'`. |
| `ItemSeparatorComponent` | `ComponentType \| ReactElement` | | Renders a component between the React items of a section. `separator` draws in the same places, and so does `renderSeparatorCell` for worklet items. |
| `SectionSeparatorComponent` | `ComponentType \| ReactElement` | | Renders a component before the first React item of a section and after the last one. |
| `stickySectionHeadersEnabled` | `boolean` | `true` on iOS, `false` on Android | Pins each header to the top while its section scrolls. |
| `initialScrollIndex` | `number` | | Opens the list at this row. It counts a header and a footer for every section, as on React Native's `SectionList`. |

On Android, a pinned header from `renderSectionHeader` is a second copy of the header. Keep its state outside the header, or a change made while it's pinned is gone when it scrolls back into place.

Its ref, `SectionListRef`, has the [methods](#methods) that take no `index`, `item` or `key`, except `getFirstVisibleIndex`, `computeVisibleIndices` and `getState`, and one of its own:

| Method | Description |
| --- | --- |
| `scrollToLocation({ sectionIndex, itemIndex, animated?, viewPosition?, viewOffset? })` | Scrolls to an item of a section and places it below the pinned header. An `itemIndex` of 0 is the section's header and 1 is its first item. |

## Migrating from `FlatList`

Change the import:

```diff
-import { FlatList } from 'react-native';
+import { Flume } from 'react-native-flume';
```

Then rename `<FlatList>` to `<Flume>`. `renderItem`, `keyExtractor`, the list components, the scroll events, viewability, pull to refresh, `scrollToIndex`, `scrollToOffset` and `scrollToEnd` keep working. A few things change:

- A list keeps the `height` in its style. FlatList grows past it to fill its parent.
- `ItemSeparatorComponent` draws between React rows. With `renderCell`, draw separators with `renderSeparatorCell` or a `separator` line.
- In a grid, `ItemSeparatorComponent` draws under each item and gets that item as `leadingItem`, as on FlashList. FlatList draws it once under each row of items.
- In a grid, an item's `width: '33%'` is a third of its column, as on FlashList. FlatList measures it against the whole row.
- In a grid, an item with `flex: 1` in a last row that isn't full is one column wide, as on FlashList. FlatList stretches it across the row.
- In a grid, a React row stays at its content height, so a tile with `flex: 1` doesn't stretch to the tallest tile in its row. Worklet rows stretch as on FlatList.
- `columnWrapperStyle` takes gaps and horizontal padding. Its `rowGap` spaces the grid's rows, where FlatList ignores it.
- A horizontal list keeps each React row at its own height. FlatList stretches a row without a height to the list's height.
- `stickyHeaderIndices` counts items only. With a `ListHeaderComponent`, subtract 1 from FlatList's indices. To pin the header itself, set `stickyListHeader`. It stays when the next pinned row arrives, where FlatList pushes it away.
- `contentContainerStyle` takes padding, gaps, a background, and `flexGrow` with `justifyContent` to place short content. Other style keys are ignored.
- Rows animate when `data` changes and stay in place when items load above them. `itemAnimations` and `maintainVisibleContentPosition` turn this off.
- `onContentSizeChange` also fires when a row the list hasn't measured yet comes on screen, so calling `scrollToEnd()` from it pulls a user who scrolls up back to the end. Open a chat at its end with `initialScrollAtEnd` and keep it there with `maintainScrollAtEnd`.
- On Android, any flick turns the page with `pagingEnabled`, as on iOS. FlatList goes back to the same page after a light flick.
- `pagingEnabled` with `snapToAlignment` turns one row per swipe on both platforms. On iOS, FlatList ignores the alignment there and turns pages as long as the list.
- `disableIntervalMomentum` works with `snapToOffsets` and `snapToIndices` too. On iOS, FlatList applies it to `snapToInterval` only.
- A list with paging or `snapTo` props keeps the same card in place when the phone turns or the list changes size. FlatList keeps the old offset, which can show another card.
- The scroll methods return a Promise. A ref typed as `FlatList<Item>`, `FlashListRef<Item>` or `LegendListRef` still fits the `ref` prop.
- `scrollsToTop` is on by default for vertical lists only, and a value you pass applies to any list. FlatList turns it on for horizontal lists too.
- `getScrollResponder()` returns an object with ScrollView's scroll methods, not the ScrollView itself.
- In development, Flume warns about each prop it doesn't support yet. It also logs the ones it doesn't need, such as `windowSize`, so you can remove them.

## Migrating from `SectionList`

Change the import:

```diff
-import { SectionList } from 'react-native';
+import { SectionList } from 'react-native-flume';
```

The changes listed for [FlatList](#migrating-from-flatlist) apply here too, and two more:

- `scrollToLocation` reaches items that haven't rendered yet, so you can remove `getItemLayout` and `onScrollToIndexFailed`.
- A `gap` in `contentContainerStyle` counts once between two sections without headers. React Native counts it again for each header and footer you don't render.

## Migrating from `FlashList`

Change the import:

```diff
-import { FlashList } from '@shopify/flash-list';
+import { Flume } from 'react-native-flume';
```

Then rename `<FlashList>` to `<Flume>`. A few things change:

- A row belongs to one item and keeps its state for that item only. Replace `useRecyclingState` with `useState` and remove `useMappingHelper`. A row far out of view unmounts, as on FlatList.
- Flip the sign of `viewOffset`. Flume subtracts it, as FlatList and LegendList do.
- `autoscrollToBottomThreshold` also keeps the list at its bottom when an item grows, a footer appears or the keyboard opens. Only the scroll to new items animates.
- `stickyHeaderConfig` takes `offset`. Its `backdropComponent` doesn't work yet.
- The ref has no `recomputeViewableItems`, `clearLayoutCacheOnUpdate` or `prepareForLayoutAnimationRender`. Flume measures rows again on its own, so you can remove these calls.

## Migrating from `LegendList`

Change the import:

```diff
-import { LegendList } from '@legendapp/list/react-native';
+import { Flume } from 'react-native-flume';
```

Then rename `<LegendList>` to `<Flume>`. A few things change:

- A row belongs to one item, as without `recycleItems`. Replace `useRecyclingState` with `useState` and `useRecyclingEffect` with `useEffect`.
- Pass a new `data` array when an item changes. `dataVersion`, `dataKey` and `itemsAreEqual` don't exist in Flume.
- `stickyHeaderConfig` takes `offset`. Its `backdropComponent` and `anchoredEndSpace` don't work yet.
- `getState()` has the fields listed under [Methods](#methods) and none of LegendList's others, such as `scrollVelocity`, `sizes`, `isNearEnd` and `listen`. Use `onScroll`, `onEndReached` and `onViewableItemsChanged` to follow the list.

## Testing

Add the setup file to your Jest config. It renders every row in JavaScript, so your tests find them all:

```json
{
  "jest": {
    "setupFiles": ["react-native-flume/jest"]
  }
}
```

## Roadmap

- [x] 0.1: Android and iOS
- [ ] 0.2: Move from FlatList, SectionList, FlashList or LegendList by changing the import
  - [x] 0.2.0
    - [x] FlatList's `refreshControl` element, `data={null}` and the other props that differed
    - [x] `ItemSeparatorComponent`, `columnWrapperStyle` and container styles
    - [x] Scroll methods that return Promises, and the remaining ref methods
    - [x] Starting offsets
    - [x] Lists without a height, and a Jest setup
  - [ ] Later 0.2 releases
    - [x] Paging and snapping
    - [x] `onContentSizeChange`
    - [x] `onLoad`
    - [x] Lists that stay at the end as their content grows
    - [x] `viewabilityConfigCallbackPairs`
    - [x] A pinned `ListHeaderComponent`
    - [x] Pinned headers that slide away on the way down
    - [x] `fadingEdgeLength`, `endFillColor` and `scrollsChildToFocus`
    - [x] `automaticallyAdjustKeyboardInsets`
    - [x] `SectionList`
    - [x] Items that span columns
    - [x] Masonry layouts
    - [x] Row lengths your data already knows
    - [x] Migration notes for FlashList and LegendList
- [x] 0.3: Native views in worklet rows
  - [x] Lottie and other libraries' views
  - [x] Views from Expo modules, such as gradients, blurs and images
  - [x] Rows, grids and horizontal lists that follow right-to-left apps
  - [x] React components inside worklet rows
  - [x] Styled words inside a text
  - [x] Images that ship with the app
  - [x] `transform` in worklet rows
- [x] 0.4: Rows of a normal `renderItem` that draw as cells, as an experimental option
- [ ] 0.5: Faster rows and no flash when the list changes
- [ ] 0.6: Web
- [ ] 1.0: First stable release

## License

MIT

---

<p align="center">Made by <a href="https://github.com/SectionTN">SectionTN</a></p>
