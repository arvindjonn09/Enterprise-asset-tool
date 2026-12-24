import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { PwaRuntime } from '@/components/pwa/pwa-runtime';
import { MotionProvider } from '@/components/shared/motion-provider';
import './globals.css';
import './workspace-design.css';
import './brand-design.css';
import './motion.css';

export const metadata: Metadata = {
  title: { default: 'Asset Management', template: '%s · Asset Management' },
  description: 'Every asset. Accounted for.',
  applicationName: 'Asset Management',
  appleWebApp: { capable: true, title: 'Asset Inventory' },
  icons: {
    icon: { url: '/igt-logo.png', type: 'image/png' },
    shortcut: '/igt-logo.png',
    apple: { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f6f8' },
    { media: '(prefers-color-scheme: dark)', color: '#111f2c' },
  ],
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get('x-nonce') || undefined;
  const themeScript = `try{const saved=localStorage.getItem('assets-theme');document.documentElement.dataset.theme=saved==='light'||saved==='dark'?saved:matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}catch{}`;
  return <html lang="en" suppressHydrationWarning><head><script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeScript }} /></head><body><MotionProvider>{children}</MotionProvider><PwaRuntime /></body></html>;
}
