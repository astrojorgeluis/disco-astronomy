import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { Acronym } from './acronym';
import { Icon } from './icon';
import { LiveDemo } from './live-demo';
import { Pair } from './pair';
import { ThemePicker } from './theme-picker';
import type { MDXComponents } from 'mdx/types';

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    Step,
    Steps,
    Acronym,
    Icon,
    LiveDemo,
    Pair,
    ThemePicker,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
