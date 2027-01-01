import { NavigationLink as Link } from './navigation-feedback';
import type { ReactNode } from 'react';
import { logout } from '../../server/actions/auth';
import { buttonStyles } from '../ui/button';
import { curriculumPreviewEnabled } from '../../features/journeys/preview';
import { MobileNavigation } from './mobile-navigation';
import { hasFeature } from '@tfk/access';
import { createClient } from '../../lib/data/client';
import { getCurrentEntitlements } from '../../lib/data/entitlements';
import { getCoachingNavigation } from '../../lib/data/coaching';

import { getUnreadNotificationCount } from '../../lib/data/notifications';
import { unreadLabel } from '../../features/notifications/domain';

type ActiveSection = 'today' | 'progress' | 'nutrition' | 'check-ins' | 'glp1' | 'training' | 'coaching' | 'coach' | 'settings' | 'reports' | 'notifications' | 'insights' | 'journeys' | 'support';
const navigation = [
  { label: 'Today', href: '/dashboard', mark: 'T', key: 'today' },
  { label: 'Progress', href: '/progress', mark: 'P', key: 'progress' },
  { label: 'Nutrition', href: '/nutrition', mark: 'N', key: 'nutrition' },
  { label: 'Check-Ins', href: '/check-ins', mark: 'C', key: 'check-ins' },
] as const;

function Brand() { return <Link href="/dashboard" className="inline-flex min-h-11 min-w-0 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20"><span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-black tracking-tight text-primary-foreground">TFK</span><span><span className="block text-sm font-black tracking-[-0.02em]">The Fat Killer</span><span className="block text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Daily clarity</span></span></Link>; }
function DesktopNavigation({ active, items }: { active: ActiveSection; items:ReadonlyArray<{label:string;href:string|null;mark:string;key:string}> }) {return <nav aria-label="Primary" className="mt-10 grid gap-1">{items.map((item) => item.href ? <Link key={item.label} href={item.href} aria-current={active === item.key ? 'page' : undefined} className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition ${active === item.key ? 'bg-[#151515] text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}><span className="flex size-7 items-center justify-center rounded-md border bg-card text-xs text-foreground" aria-hidden="true">{item.mark}</span>{item.label}</Link> : <span key={item.label} aria-disabled="true" className="flex cursor-not-allowed items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-muted-foreground/55"><span className="flex size-7 items-center justify-center rounded-md border text-xs" aria-hidden="true">{item.mark}</span>{item.label}<span className="ml-auto text-[9px] uppercase tracking-wider">Soon</span></span>)}</nav>; }

export async function AppShell({ children, active, glp1Entitled }: { children: ReactNode; active: ActiveSection; glp1Entitled?: boolean }) {
  const supabase=(await createClient());const [entitlements,coaching,unread]=await Promise.all([getCurrentEntitlements(supabase),getCoachingNavigation(supabase),getUnreadNotificationCount()]);const showGLP1=glp1Entitled??hasFeature(entitlements,'glp1_journal');let items:Array<{label:string;href:string|null;mark:string;key:string}>=[...navigation,{label:`Notifications (${unreadLabel(unread)})`,href:"/notifications",mark:"🔔",key:"notifications"}];if(hasFeature(entitlements,'ai_insights'))items.push({label:'Insights',href:'/insights',mark:'I',key:'insights'});if(hasFeature(entitlements,'advanced_reports'))items.push({label:'Reports',href:'/reports',mark:'R',key:'reports'});if(hasFeature(entitlements,'workouts'))items.splice(4,0,{label:'Training',href:'/training',mark:'T',key:'training'});if(curriculumPreviewEnabled(process.env)&&hasFeature(entitlements,'workouts'))items.push({label:'Journeys',href:'/journeys',mark:'J',key:'journeys'});if(showGLP1)items.splice(4,0,{label:'GLP-1 Journal',href:'/glp1',mark:'G',key:'glp1'});if(coaching.hasClientRelationship)items.splice(items.length-1,0,{label:'Coaching',href:'/coaching',mark:'C',key:'coaching'});if(coaching.canCoach&&hasFeature(entitlements,'coach_access'))items.splice(items.length-1,0,{label:'Coach Dashboard',href:'/coach',mark:'D',key:'coach'});if(coaching.role==='admin')items.push({label:'Support case',href:'/admin/support',mark:'S',key:'support'});
  return <div className="tfk-screen bg-background lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
    <aside className="hidden overflow-y-auto border-r bg-card px-5 py-6 lg:fixed lg:inset-y-0 lg:flex lg:w-[248px] lg:flex-col"><Brand /><DesktopNavigation active={active} items={items}/><div className="mt-auto grid gap-2 border-t pt-5"><Link href="/settings/profile" aria-current={active === 'settings' ? 'page' : undefined} className={buttonStyles({ variant: active === 'settings' ? 'outline' : 'ghost', className: 'justify-start' })}>Settings</Link><form action={logout}><button type="submit" className={buttonStyles({ variant: 'ghost', className: 'w-full justify-start' })}>Log out</button></form></div></aside>
    <div className="min-w-0 lg:col-start-2">
      <header className="tfk-mobile-header sticky z-20 border-b bg-card/95 px-4 py-2 backdrop-blur lg:hidden">
        <div className="flex items-center justify-between gap-2"><Brand /><Link href="/settings/profile" aria-current={active === 'settings' ? 'page' : undefined} className={buttonStyles({ variant: 'ghost', size: 'sm', className: 'shrink-0' })}>Settings</Link></div>
      </header>
      <main className="tfk-mobile-content mx-auto w-full min-w-0 max-w-7xl px-4 pt-5 sm:px-6 sm:pt-8 lg:px-10 lg:py-10 xl:px-12">{children}</main>
    </div>
    <MobileNavigation active={active} items={items}/>
  </div>;
}
