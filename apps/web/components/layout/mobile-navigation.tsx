'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { NavigationLink as Link } from './navigation-feedback';

export type NavigationItem = { label: string; href: string | null; mark: string; key: string };

const primaryKeys = ['today', 'progress', 'nutrition', 'check-ins'];
const settingsItem: NavigationItem = { label: 'Settings', href: '/settings/profile', mark: 'S', key: 'settings' };

function TabIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    today: <><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 9v12"/></>,
    progress: <><path d="M4 19V5M4 19h16M8 14l4-4 3 3 5-7"/><path d="M16 6h4v4"/></>,
    nutrition: <><path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18M20 3c-4 2-5 5-5 9h5M20 3v18"/></>,
    'check-ins': <><rect x="4" y="5" width="16" height="16" rx="3"/><path d="M9 5V3h6v2M8 13l3 3 5-6"/></>,
    more: <><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></>,
  };
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function tabClasses(current: boolean) {
  return `flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-0.5 py-1.5 text-center text-[11px] font-semibold leading-tight transition-colors ${current ? 'bg-muted text-primary font-bold' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`;
}

export function MobileNavigation({ active, items }: { active: string; items: ReadonlyArray<NavigationItem> }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const primary = primaryKeys.flatMap(key => items.filter(item => item.key === key));
  // Preserve every server-filtered destination. No entitlements or routes
  // are computed here; the mobile UI only groups the existing links.
  const extra = [...items.filter(item => !primaryKeys.includes(item.key)), settingsItem];
  const activeExtra = extra.find(item => item.key === active);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    function dismissEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', dismissEscape);
    };
  }, [open]);

  return <div ref={root} onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} className="tfk-mobile-nav fixed inset-x-0 bottom-0 z-30 border-t bg-card shadow-[0_-4px_24px_rgb(15_23_42/0.07)] lg:hidden">
    <nav aria-label="Mobile primary" className="tfk-mobile-nav-row mx-auto grid max-w-xl grid-cols-5 items-stretch gap-1 px-2 py-1.5">
      {primary.map(item => item.href ? <Link key={item.key} href={item.href} aria-current={active === item.key ? 'page' : undefined} className={tabClasses(active === item.key)} onClick={() => setOpen(false)}>
        <TabIcon name={item.key}/><span>{item.label}</span>
      </Link> : <span key={item.key} aria-disabled="true" className={tabClasses(false)}><TabIcon name={item.key}/><span>{item.label}</span></span>)}
      <button ref={trigger} type="button" aria-expanded={open} aria-controls={panelId} aria-label={activeExtra ? `More, current section: ${activeExtra.label}` : 'More'} className={tabClasses(Boolean(activeExtra) || open)} onClick={() => setOpen(value => !value)}><TabIcon name="more"/><span>More</span></button>
    </nav>
    <nav id={panelId} hidden={!open} aria-label="More destinations" className="tfk-mobile-more-panel absolute overflow-y-auto overscroll-contain rounded-2xl border bg-card p-3 shadow-xl">
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {extra.map(item => item.href ? <Link key={item.key} href={item.href} aria-current={active === item.key ? 'page' : undefined} className={`flex min-h-11 min-w-0 items-center rounded-lg px-3 py-2 text-sm font-semibold break-words ${active === item.key ? 'bg-secondary text-white' : 'text-foreground hover:bg-muted'}`} onClick={() => { setOpen(false); trigger.current?.focus(); }}>{item.label}</Link> : <span key={item.key} aria-disabled="true" className="flex min-h-11 items-center rounded-lg px-3 py-2 text-sm text-muted-foreground">{item.label} (Soon)</span>)}
      </div>
    </nav>
  </div>;
}
