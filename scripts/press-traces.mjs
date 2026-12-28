// Writes cpp/tests/press_traces.h: random touches, and what React Native's own Pressability makes of them.
// node scripts/press-traces.mjs [how many] [seed] [file]
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const [count = 120, seed = 1, file = 'cpp/tests/press_traces.h'] = process.argv.slice(2);

const source = require.resolve('react-native/Libraries/Pressability/Pressability.js');
const { code } = require('@babel/core').transformSync(readFileSync(source, 'utf8'), {
  filename: source,
  babelrc: false,
  configFile: false,
  presets: [require.resolve('@react-native/babel-preset')],
});

// A clock that only moves when a touch does.
let now = 0;
let timers = [];
const setTimeout = (run, wait) => {
  const timer = { run, at: now + wait };
  timers.push(timer);
  return timer;
};
const clearTimeout = (timer) => {
  timers = timers.filter((other) => other !== timer);
};
const until = (time) => {
  for (;;) {
    const next = timers.filter(({ at }) => at <= time).sort((a, b) => a.at - b.at)[0];
    if (next === undefined) break;
    clearTimeout(next);
    now = next.at;
    next.run();
  }
  now = time;
};

const mocks = {
  invariant: (holds, message) => {
    if (!holds) throw new Error(message);
  },
  Platform: { default: { OS: 'ios' } },
  ReactNativeFeatureFlags: { shouldPressibilityUseW3CPointerEventsForHover: () => false },
};
const module = { exports: {} };
vm.runInNewContext(`(function(require, module, exports){${code}\n})`, {
  process: { env: {} },
  Date: { now: () => now },
  Math,
  Object,
  setTimeout,
  clearTimeout,
})(
  (name) => {
    const known = Object.keys(mocks).find((mock) => name.endsWith(mock));
    if (known !== undefined) return mocks[known];
    if (name.endsWith('Rect')) return { normalizeRect: (rect) => rect };
    if (name.startsWith('@babel/runtime')) return require(name);
    return { __esModule: true, default: { emitEvent() {} }, isHoverEnabled: () => false };
  },
  module,
  module.exports,
);
const Pressability = module.exports.default;

let state = Number(seed);
const random = (below) => {
  state = (state * 48271) % 2147483647;
  return state % below;
};
const pick = (values) => values[random(values.length)];

// The box is 100 to 200 on the page and React Native adds 20, so a finger at 215 still presses and one at 225 does not.
const PLACES = [150, 155, 158, 163, 185, 215, 225, 260];
const view = { measure: (tell) => tell(1, 1, 100, 100, 100, 100) };

const lines = [];
for (let trace = 0; trace < Number(count); trace++) {
  now = 0;
  timers = [];
  const told = [];
  const tell = (step) => () => told.push(`${step}${now}`);
  const long = random(3) > 0;
  const rules = {
    delayPressIn: pick([0, 0, 0, 40, 200]),
    delayPressOut: pick([0, 0, 0, 100, 250]),
    delayLongPress: pick([undefined, undefined, 0, 200, 800]),
    minPressDuration: pick([undefined, undefined, 0]),
  };
  const press = new Pressability({
    ...rules,
    onPressIn: tell('I'),
    onPressOut: tell('O'),
    onPress: tell('P'),
    onLongPress: long ? tell('L') : undefined,
  });
  const on = press.getEventHandlers();
  const event = (pageX) => ({
    currentTarget: view,
    persist() {},
    nativeEvent: { pageX, pageY: 150, touches: [], changedTouches: [] },
  });
  const steps = [];
  const outWaits = () =>
    told.filter((step) => step[0] === 'I').length > told.filter((step) => step[0] === 'O').length;
  const pass = () => until(now + pick([13, 27, 61, 97, 143, 307, 653]));
  // A touch of its own never comes before the Out of the one before it, where the two differ.
  const settle = () => {
    while (outWaits()) until(now + 7);
  };
  for (let touches = 1 + random(2); touches > 0; touches--) {
    settle();
    pass();
    // It keeps the place of a touch that ended before its delay, and measures the next one from there.
    press._touchActivatePosition = null;
    steps.push(`d${now},150`);
    on.onResponderGrant(event(150));
    let inside = true;
    for (let moves = random(5); moves > 0; moves--) {
      pass();
      const x = pick(PLACES);
      const enters = !inside && x < 220;
      if (enters) settle();
      inside = x < 220;
      steps.push(`m${now},${x}`);
      on.onResponderMove({ ...event(x), nativeEvent: { ...event(x).nativeEvent, pageX: x } });
    }
    pass();
    const ends = random(4) > 0;
    steps.push(`${ends ? 'u' : 'c'}${now},0`);
    if (ends) on.onResponderRelease(event(150));
    else on.onResponderTerminate(event(150));
  }
  until(now + 2000);
  const { delayPressIn, delayPressOut, delayLongPress = -1, minPressDuration = 130 } = rules;
  lines.push(
    `${[delayPressIn, delayPressOut, delayLongPress, minPressDuration, long ? 1 : 0].join(' ')} | ${steps.join(' ')} | ${told.join(' ')}`,
  );
}

writeFileSync(
  file,
  `#pragma once

// Written by scripts/press-traces.mjs from React Native's Pressability. Each line has delayIn, delayOut, delayLong, least and whether it
// takes a long press, then a finger that goes down, moves, lets go or loses its touch (time, x), then what was told and when.
inline constexpr const char* kPressTraces = R"(
${lines.join('\n')}
)";
`,
);
console.log(`${lines.length} traces in ${file}`);
