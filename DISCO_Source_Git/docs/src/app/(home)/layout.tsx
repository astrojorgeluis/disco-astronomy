import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { baseOptions } from '@/lib/layout.shared';

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <HomeLayout
      {...baseOptions()}
      links={[
        { text: 'Documentation', url: '/docs', active: 'nested-url' },
        { text: 'Try it', url: '/docs/start/demo' },
        { text: 'Accuracy', url: '/docs/science/validation' },
        { text: 'Cite', url: '/docs/reference/citation' },
      ]}
    >
      {children}
    </HomeLayout>
  );
}
