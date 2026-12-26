import type { Metadata } from 'next';
import localFont from 'next/font/local';
import OverviewClient from '@/app/overview/OverviewClient';
import '@/app/overview/overview.css';

// The latin subsets of the Google Fonts files, committed so the build does
// not download them. The overview page's text is all latin. The metric-matched
// fallback faces are defined in overview.css.
const display = localFont({
  src: [
    { path: './fonts/barlow-condensed-latin-500.woff2', weight: '500' },
    { path: './fonts/barlow-condensed-latin-600.woff2', weight: '600' },
    { path: './fonts/barlow-condensed-latin-700.woff2', weight: '700' }
  ],
  adjustFontFallback: false,
  fallback: ['Barlow Condensed Fallback'],
  variable: '--ov-font-display'
});

const mono = localFont({
  src: [
    { path: './fonts/ibm-plex-mono-latin-400.woff2', weight: '400' },
    { path: './fonts/ibm-plex-mono-latin-500.woff2', weight: '500' },
    { path: './fonts/ibm-plex-mono-latin-600.woff2', weight: '600' }
  ],
  adjustFontFallback: false,
  fallback: ['IBM Plex Mono Fallback'],
  variable: '--ov-font-mono'
});

// Space Grotesk is one variable file, declared at the three weights used.
const body = localFont({
  src: [
    { path: './fonts/space-grotesk-latin.woff2', weight: '400' },
    { path: './fonts/space-grotesk-latin.woff2', weight: '500' },
    { path: './fonts/space-grotesk-latin.woff2', weight: '700' }
  ],
  adjustFontFallback: false,
  fallback: ['Space Grotesk Fallback'],
  variable: '--ov-font-body'
});

export const metadata: Metadata = {
  title: 'ApproachViz — System Overview',
  description:
    'Interactive architecture briefing: data pipeline, Rust runtime, shared core, and the web rendering stack behind ApproachViz.'
};

export default function OverviewPage() {
  return (
    <div className={`${display.variable} ${mono.variable} ${body.variable}`}>
      <OverviewClient />
    </div>
  );
}
