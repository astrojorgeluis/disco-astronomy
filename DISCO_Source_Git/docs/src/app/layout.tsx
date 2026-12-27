import type { Metadata } from 'next';
import '@fontsource-variable/inter/opsz.css';
import 'katex/dist/katex.min.css';
import { Provider } from '@/components/provider';
import { appName, base } from '@/lib/shared';
import './global.css';

export const metadata: Metadata = {
  metadataBase: new URL('https://astrojorgeluis.github.io'),
  title: { default: `${appName}: deproject and measure protoplanetary disks`, template: `%s | ${appName}` },
  description: 'Deprojection Image Software for Circumstellar Objects: open a continuum image, see the disk face-on and measure it.',
  icons: { icon: `${base}/favicon.svg` },
  openGraph: { siteName: appName, images: [`${base}/images/overview.webp`] },
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex flex-col min-h-screen">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
