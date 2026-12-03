'use client';

import Link from 'next/link';
import { Download, LogOut } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { clearOfflineCache } from '@/components/pwa/pwa-runtime';
import { navMatches, visibleNavigation } from '@/components/navigation/app-navigation';
import { useKnowledgeNavigation } from '@/components/navigation/navigation-permissions';

export function AppSidebarNav({ isAdmin = false, canViewFinancials = false, financialOnly = false }: { isAdmin?: boolean; canViewFinancials?: boolean; financialOnly?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const canViewKnowledgeBase = useKnowledgeNavigation(financialOnly);
  const links = visibleNavigation(isAdmin, canViewFinancials, financialOnly, canViewKnowledgeBase);

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    await clearOfflineCache();
    router.push('/login');
    router.refresh();
  }

  return (
    <nav className="nav-list">
      {links.map(({ href, label, icon: Icon, group }, index) => <div key={href} className="nav-entry">{(index === 0 || links[index - 1].group !== group) && <span className="nav-group">{group}</span>}<Link className={`nav-item ${navMatches(pathname, href) ? 'active' : ''}`} aria-current={navMatches(pathname, href) ? 'page' : undefined} href={href}><Icon size={19} /><span>{label}</span></Link></div>)}
      {!financialOnly && <a className="nav-item android-download" href="/downloads/AssetHalo.apk" download><Download size={19} /><span>Get Android app</span></a>}
      <button className="nav-item" onClick={logout}><LogOut size={20} /><span>Sign out</span></button>
    </nav>
  );
}
