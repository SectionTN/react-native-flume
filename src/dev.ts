export const isDev =
  typeof __DEV__ === 'undefined' ? process.env.NODE_ENV !== 'production' : __DEV__;
