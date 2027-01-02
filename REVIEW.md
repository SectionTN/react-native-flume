# Review instructions

Flume is a native list for React Native. RecyclerView draws it on Android (Kotlin) and UICollectionView on iOS (Objective-C++). A wrong index, offset or length shows up in an app as a jump, an empty row, a list that scrolls by itself, or a crash.

## Where the code lives

- `cpp/core` and `cpp/bindings` run on both platforms.
- `cpp/adapter` runs on iOS only. Most of its files have a Kotlin version with the same rules in `android/src/main/java/me/sectiontn/flume`, for example `ScrollTargets` and `ContentAnchor`.
- `src` is the JavaScript side: the props, the diff of the data and the React rows.

## How to review

- Read every changed function in full, then its callers and the code that reads the state it writes.
- Follow real lists through the change with numbers: how many rows, which ones are in view, the offset before and after.
- When a rule changes on one platform, read the same rule on the other one and give both the same input. A different result is a finding, unless the code says why.
- When a bug is fixed in one place, look for other places with the same cause.
- For a claim about React Native, Yoga, RecyclerView or UIKit, name the source file or the documented rule. React Native is in `node_modules/react-native`.

## Lists that every change has to survive

- No rows, one row, fewer rows than a screen, a row taller than the screen.
- A list at its start, at its end, and past its end because the content got shorter.
- A header, a footer, separators and sticky rows. They are in view like a row, but they are not data.
- Inverted, horizontal, right to left, grids, spans and masonry.
- Rows that are added, removed, moved and resized in the same change, and a change that replaces every row in view.
- A change while the user drags, while the list flings, during an animated scroll, and while a jump waits for its rows.
- React rows that arrive some frames later next to worklet rows that are measured at once.
- Limits and caches: the limit of rows for a jump, rows outside the screen that use up that limit, a reused cell that keeps the state of the row before it.
- A Promise of a scroll method that has to settle on every path, also when the list is emptied or leaves the window.

## What each severity means here

- Important: a crash, a hang, a wrong row or place on the screen, an empty row that the change could avoid, a callback or Promise that is lost, or a difference between the platforms that a user can see.
- Nit: a cost that grows with the number of rows but stays small, a comment or a name that says something false, a fix without a test where a test is possible.

## How to write a finding

Start with what the user sees, then the input that leads there, then the lines that cause it, with `file:line`. Say if it follows from the code or if you suspect it. Name a fix when there is a clear one.

## Do not report

- Formatting, lint and types. CI checks them.
- Style, naming and refactoring without an effect on behavior.
- Missing tests for code that the change did not touch.
