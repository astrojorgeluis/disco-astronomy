import Link from 'next/link';
import { Acronym } from '@/components/acronym';
import { CopyCommand } from '@/components/copy-command';
import { DeprojectSlider } from '@/components/deproject-slider';
import { FeatureTour } from '@/components/feature-tour';
import { LiveDemo } from '@/components/live-demo';
import { ThemePicker } from '@/components/theme-picker';
import { base } from '@/lib/shared';

const results = [
  ['Geometry', 'Centre, inclination and position angle, measured by a neural network that also says how far it may be wrong.', '/docs/interface/geometry'],
  ['Size and flux', 'R68 and R90 without the beam, the flux, and the dust mass that it implies.', '/docs/interface/profiles'],
  ['Rings and gaps', 'The radial profile, and the radius and width of each ring.', '/docs/interface/profiles'],
  ['Asymmetries', 'What is left after removing the symmetric disk: arcs, spirals and shadows.', '/docs/interface/geometry'],
];
const facts = [
  ['1.1°', 'median difference from the published orientation, in 18 DSHARP disks'],
  ['About 1 s', 'to find and measure a disk in a 3000 × 3000 image, without a GPU'],
  ['30 s', 'to measure the 18 DSHARP disks from the command line, on a laptop'],
];

const ways = [
  {
    name: 'Interface',
    text: 'To look at a disk, check it and make figures.',
    items: ['Deprojected image, polar map, model and residuals', 'Drag the ellipse and see what changes', 'Regions, contours, cuts and statistics', 'Figures for a paper, and FITS files'],
    command: `$ disco-start gui

  Open    http://127.0.0.1:8000
  Stop    close the DISCO tab, or press Ctrl+C here`,
    url: '/docs/interface/starting',
    action: 'Start the interface',
  },
  {
    name: 'Command line',
    text: 'To measure many disks in the same way.',
    items: ['A whole folder with one command', 'One table with every disk, its errors and its warnings', 'Several bands of a disk at one common beam', 'Works in scripts and on servers'],
    command: `$ disco-start AS209_continuum.fits --csv on

Geometry  : i = 34.9° ± 1.0°  |  PA = 85.8° ± 1.8°
Disk size : R68 = 0.662 ± 0.289"  |  R90 = 1.044 ± 0.087"
Flux      : 257.2 ± 26 mJy
Dust mass : 106 ± 11 M_earth  (20 K, if optically thin)`,
    url: '/docs/cli/usage',
    action: 'Use the command line',
  },
];

export default function HomePage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-6">
      <section className="grid items-center gap-12 py-16 lg:grid-cols-[1.1fr_1fr] lg:py-24">
        <div>
          <h1 className="flex items-center gap-5 text-6xl font-bold tracking-tight sm:text-7xl">
            <img src={`${base}/images/disco-mark.svg`} alt="" className="size-20 sm:size-28 dark:hidden" />
            <img src={`${base}/images/disco-mark-dark.svg`} alt="" className="hidden size-20 sm:size-28 dark:block" />
            DISCO
          </h1>
          <p className="mt-3 text-lg text-fd-muted-foreground"><Acronym /></p>
          <p className="mt-8 max-w-xl text-xl leading-relaxed">
            Open an image of a protoplanetary disk, see it from above, and measure its rings, size and flux. In an interface, or from the command line.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/docs/start/first-disk" className="inline-flex h-11 items-center rounded-lg bg-fd-primary px-5 font-semibold text-fd-primary-foreground hover:opacity-90">
              Measure your first disk
            </Link>
            <CopyCommand>pip install disco-astronomy</CopyCommand>
          </div>
          <p className="mt-5 text-sm text-fd-muted-foreground">Free and open source. For Linux, macOS and Windows. Your images stay on your computer.</p>
        </div>
        <DeprojectSlider />
      </section>

      <section className="pb-20">
        <h2 className="text-3xl font-bold">See it at work</h2>
        <p className="mt-3 max-w-2xl leading-relaxed text-fd-muted-foreground">
          Real recordings of DISCO, one task at a time, with some waits shortened. Choose the one that you want to see.
        </p>
        <FeatureTour />
      </section>

      <section className="pb-20">
        <h2 className="text-3xl font-bold">What you get from an image</h2>
        <p className="mt-3 max-w-2xl leading-relaxed text-fd-muted-foreground">
          One press of Deproject gives all of these. Each can be saved as a figure, a table or a FITS file. <Link href="/docs/start/results" className="font-medium text-fd-primary hover:underline">See every result</Link>
        </p>
        <img src={`${base}/images/products.webp`} width={1255} height={962} loading="lazy" alt="The results for HD 143006: deprojected disk, axisymmetric model, residuals, polar map, radial profile and flux inside each radius" className="mx-auto mt-8 w-full max-w-4xl rounded-xl border" />
        <div className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
          {results.map(([title, text, url]) => (
            <Link key={title} href={url} className="group border-t-2 border-fd-primary/60 pt-4">
              <h3 className="text-lg font-semibold group-hover:text-fd-primary">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-fd-muted-foreground">{text}</p>
            </Link>
          ))}
        </div>
        <div className="mt-12 rounded-2xl border bg-fd-card p-8">
          <div className="grid gap-8 sm:grid-cols-3">
            {facts.map(([number, text]) => (
              <div key={number}>
                <p className="text-3xl font-bold">{number}</p>
                <p className="mt-2 text-sm text-fd-muted-foreground">{text}</p>
              </div>
            ))}
          </div>
          <Link href="/docs/science/validation" className="mt-6 inline-block text-sm font-medium text-fd-primary hover:underline">See the tests, and when it can fail</Link>
        </div>
      </section>

      <section className="pb-20">
        <h2 className="text-3xl font-bold">One program, two ways to use it</h2>
        <p className="mt-3 max-w-2xl leading-relaxed text-fd-muted-foreground">
          Look at a disk in the interface, or measure a whole survey from the terminal. Both give the same numbers. <Link href="/docs/start/two-ways" className="font-medium text-fd-primary hover:underline">Compare them</Link>
        </p>
        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          {ways.map(({ name, command, text, items, url, action }) => (
            <div key={name} className="flex min-w-0 flex-col rounded-2xl border bg-fd-card p-6 sm:p-8">
              <h3 className="text-xl font-semibold">{name}</h3>
              <p className="mt-2 text-fd-muted-foreground">{text}</p>
              <ul className="mt-5 mb-6 space-y-2 text-sm">
                {items.map((item) => <li key={item} className="flex gap-3"><span className="text-fd-primary" aria-hidden>✓</span>{item}</li>)}
              </ul>
              <pre className="mt-auto overflow-x-auto [scrollbar-color:#4a4060_transparent] [scrollbar-width:thin] rounded-xl border bg-[#130f19] p-4 font-mono text-[12.5px] leading-relaxed text-[#ddd6ea]">{command}</pre>
              <Link href={url} className="mt-5 font-semibold text-fd-primary hover:underline">{action} →</Link>
            </div>
          ))}
        </div>
      </section>

      <section id="demo" className="scroll-mt-20 pb-20">
        <h2 className="text-3xl font-bold">Try the interface here</h2>
        <p className="mt-3 max-w-2xl leading-relaxed text-fd-muted-foreground">
          DISCO has already measured this disk. Press <b>Deproject</b> to see it from above.
        </p>
        <div className="relative left-1/2 w-[min(1400px,calc(100vw-3rem))] -translate-x-1/2">
          <LiveDemo />
        </div>
      </section>

      <section className="pb-20">
        <h2 className="text-3xl font-bold">Your images, your layout, your colours</h2>
        <p className="mt-3 max-w-2xl leading-relaxed text-fd-muted-foreground">
          Seven themes and a light mode, eight colour maps, and panels that you can move. Choose a colour to see another disk in another theme.
        </p>
        <ThemePicker />
      </section>

      <footer className="flex flex-wrap justify-between gap-4 border-t py-8 text-sm text-fd-muted-foreground">
        <span>Developed by <a href="https://astrojorgeluis.github.io/" className="font-medium text-fd-foreground hover:underline">Jorge Luis Guzmán-Lazo</a> at the YEMS Millennium Nucleus. MIT licence.</span>
        <Link href="/docs/reference/citation" className="hover:text-fd-foreground">Citation and credits</Link>
      </footer>
    </div>
  );
}
