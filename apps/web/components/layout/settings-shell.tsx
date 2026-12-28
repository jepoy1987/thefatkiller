import Link from 'next/link';
import type { ReactNode } from 'react';
import { AppShell } from './app-shell';
import { InstallAppControl } from './pwa-install';

const links = [
  { key: 'profile', label: 'Profile', href: '/settings/profile' },
  { key: 'goals', label: 'Goals & targets', href: '/settings/goals' },
  { key: 'notifications', label: 'Notifications', href: '/settings/notifications' },
  { key: 'billing', label: 'Billing', href: '/settings/billing' },
  { key: 'account', label: 'Delete account', href: '/settings/account' },
] as const;

export function SettingsShell({ active, children }: { active: 'account' | 'profile' | 'goals' | 'billing' | 'notifications'; children: ReactNode }) {
  return <AppShell active="settings">
    <div className="grid min-w-0 gap-5 sm:gap-7">
      <header><p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Account</p><h1 className="mt-2 text-3xl font-bold tracking-[-0.035em] sm:text-4xl">Settings</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Keep your identity, targets, and plan details up to date.</p></header>
      <div className="grid min-w-0 gap-5 sm:gap-7 lg:grid-cols-[190px_minmax(0,1fr)]">
        <nav aria-label="Settings" className="grid grid-cols-2 gap-2 lg:grid-cols-1 lg:content-start">
          {links.map(link => <Link key={link.key} href={link.href} aria-current={active === link.key ? 'page' : undefined} className={`flex min-h-11 min-w-0 items-center rounded-lg px-3 py-2.5 text-sm font-semibold break-words ${link.key === 'account' ? 'col-span-2 border-t lg:col-span-1' : ''} ${active === link.key ? 'bg-secondary text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>{link.label}</Link>)}
        </nav>
        <div className="grid min-w-0 gap-4 sm:gap-5"><InstallAppControl />{children}</div>
      </div>
    </div>
  </AppShell>;
}
