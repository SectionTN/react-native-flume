import type { ComponentType } from 'react';
import type { SectionCellPartProps } from './SectionList';
import { isDev } from './store';
import type { CellPart, CellPartProps } from './types';

// biome-ignore lint/suspicious/noExplicitAny: each part is typed by the rows it is in
type Any = any;
type AnyPart = ComponentType<Any>;

const MANY = 200;

// A part's number is its place here, which worklets and native know it by.
const components: AnyPart[] = [];
const parts = new WeakMap<object, CellPart>();

// Makes a React component one that cell.react can show in a worklet row. Call it next to the component, outside of any other.
export function cellPart(
  component: ComponentType<CellPartProps<Any>> | ComponentType<SectionCellPartProps<Any, Any>>,
): CellPart {
  if (component == null) {
    throw new Error(`[Flume] cellPart needs a React component and got ${component}`);
  }
  let part = parts.get(component);
  if (part === undefined) {
    part = Object.freeze({ part: components.push(component) - 1 });
    parts.set(component, part);
    if (isDev && components.length === MANY) {
      console.warn(
        `[Flume] cellPart has made ${MANY} parts. Call it once for a component, outside of any other, or its state is lost on every render.`,
      );
    }
  }
  return part;
}

export const partComponent = (part: number): AnyPart | undefined => components[part];
