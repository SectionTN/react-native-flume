import { act, Component, type ReactNode } from 'react';
import { expect, it } from 'vitest';
import { ours, print, reacts, type Tree } from './twoReconcilers';

const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

export type Log = (...said: unknown[]) => void;
// Draws an element, or runs something, and notes what shows after it.
export type Do = (what: ReactNode | (() => unknown)) => Promise<void>;
type Case = (run: Do, log: Log) => Promise<void> | void;

export const View = 'view' as unknown as (props: {
  id?: string;
  ref?: unknown;
  children?: ReactNode;
}) => ReactNode;

// Without act, promises and timers run by themselves, as in an app.
async function told(tree: Tree, scenario: Case, acts: boolean): Promise<string[]> {
  const lines: string[] = [];
  const log: Log = (...said) => {
    lines.push(said.join(' '));
  };
  const run: Do = async (what) => {
    const errors = tree.errors;
    // React gives act what no boundary took.
    try {
      const go = async () => {
        if (typeof what === 'function') await what();
        else tree.render(what);
      };
      if (acts) await act(go);
      else {
        await go();
        await wait(20);
      }
    } catch (error) {
      for (const each of error instanceof AggregateError ? error.errors : [error])
        errors.push(each.message);
    }
    lines.push(`= ${print(tree.children, false)}`);
    for (const error of errors.splice(0)) lines.push(`! ${error}`);
  };
  await scenario(run, log);
  return lines;
}

export const both = (name: string, scenario: Case, acts = true) =>
  it(name, async () => {
    scope.IS_REACT_ACT_ENVIRONMENT = acts;
    const react = await told(reacts(), scenario, acts);
    expect(await told(ours(), scenario, acts)).toEqual(react);
    // A case that says nothing proves nothing.
    expect(react.length).toBeGreaterThan(1);
  });

export class Boundary extends Component<{ log?: Log; children?: ReactNode }, { error: unknown }> {
  override state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  override componentDidCatch(error: unknown) {
    this.props.log?.('caught', (error as Error).message);
  }
  override render() {
    const { error } = this.state;
    return error === null ? this.props.children : `failed: ${(error as Error).message}`;
  }
}

export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
