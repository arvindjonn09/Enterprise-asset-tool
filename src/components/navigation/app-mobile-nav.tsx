"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { clearOfflineCache } from "@/components/pwa/pwa-runtime";
import {
  Download,
  LogOut,
  Menu,
  Smartphone,
  UserRound,
  X,
} from "lucide-react";
import {
  KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { mobilePrimaryNavigation, navMatches, visibleNavigation } from "@/components/navigation/app-navigation";
import { useKnowledgeNavigation } from "@/components/navigation/navigation-permissions";

export function AppMobileNav({ isAdmin = false, canViewFinancials = false, financialOnly = false }: { isAdmin?: boolean; canViewFinancials?: boolean; financialOnly?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const primaryLinks = financialOnly ? visibleNavigation(false, true, true) : mobilePrimaryNavigation;
  const canViewKnowledgeBase = useKnowledgeNavigation(financialOnly);
  const moreLinks = visibleNavigation(isAdmin, canViewFinancials, financialOnly, canViewKnowledgeBase).filter((item) => !primaryLinks.some((primary) => primary.href === item.href));
  const moreActive = moreLinks.some(({ href }) => navMatches(pathname, href));

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.focus();
  }, [open]);

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    await clearOfflineCache();
    router.push("/login");
    router.refresh();
  }

  function close() {
    setOpen(false);
    window.setTimeout(() => openerRef.current?.focus());
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [
      ...(dialogRef.current?.querySelectorAll<HTMLElement>(
        'a[href],button:not([disabled]),[tabindex]:not([tabindex="-1"])',
      ) || []),
    ];
    if (!focusable.length) return event.preventDefault();
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      <nav className="mobile-app-nav" aria-label="Application navigation">
        {primaryLinks.map(({ href, label, icon: Icon }) => {
          const active = navMatches(pathname, href);
          return (
            <Link key={href} className={active ? "active" : ""} aria-current={active ? "page" : undefined} href={href}>
              <Icon size={19} />
              {label}
            </Link>
          );
        })}
        <button ref={openerRef} className={moreActive ? "active" : ""} aria-expanded={open} aria-controls="mobile-navigation-drawer" onClick={() => setOpen(true)}>
          <Menu size={19} />
          More
        </button>
      </nav>
      <AnimatePresence>
      {open && (
        <motion.div key="mobile-nav" className="mobile-nav-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onMouseDown={(event) => event.target === event.currentTarget && close()}>
          <motion.section ref={dialogRef} className="mobile-nav-drawer" role="dialog" aria-modal="true" aria-labelledby="mobile-navigation-title" tabIndex={-1} onKeyDown={handleKeyDown} initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", damping: 34, stiffness: 360 }}>
            <header>
              <div>
                <strong id="mobile-navigation-title">All sections</strong>
                <span>Asset Management</span>
              </div>
              <button aria-label="Close navigation" onClick={close}><X /></button>
            </header>
            <div id="mobile-navigation-drawer">
              <Link href="/profile" onClick={() => setOpen(false)}><UserRound size={19} />My profile</Link>
              <Link className="web-app-install-link" href="/help-resources#install-web-app" onClick={() => setOpen(false)}><Smartphone size={19} />Add to Home Screen</Link>
              {moreLinks.map(({ href, label, icon: Icon }) => {
                const active = navMatches(pathname, href);
                return <Link key={href} className={active ? "active" : ""} aria-current={active ? "page" : undefined} href={href} onClick={() => setOpen(false)}><Icon size={19} />{label}</Link>;
              })}
              {!financialOnly && <a className="android-download" href="/downloads/AssetHalo.apk" download onClick={() => setOpen(false)}><Download size={19} />Get Android app</a>}
              <button onClick={() => void signOut()}><LogOut size={19} />Sign out</button>
            </div>
          </motion.section>
        </motion.div>
      )}
      </AnimatePresence>
      <div className="mobile-nav-spacer" aria-hidden="true" />
    </>
  );
}
