'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase, supabaseConfigured } from '@/lib/supabase';
import { PageTitleProvider, usePageTitle } from '@/lib/pageTitle';
import { isDeactivated } from '@/lib/deactivated';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import ConfigWarning from './ConfigWarning';
import ImpersonationBanner from './ImpersonationBanner';

type Role = 'admin' | 'hr';

/**
 * Layout-level admin shell. Mounted once in app/(admin)/layout.tsx and
 * persists across all admin route navigations — the sidebar, topbar and
 * auth check only run a single time instead of on every page transition.
 *
 * Individual pages call `usePageTitle('…')` to update the TopBar heading.
 */
export default function AppShellLayout({ children }: { children: React.ReactNode }) {
  return (
    <PageTitleProvider>
      <AppShellInner>{children}</AppShellInner>
    </PageTitleProvider>
  );
}

function AppShellInner({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { title, eyebrow } = usePageTitle();
  const [status, setStatus] = useState<'loading' | 'ready' | 'redirecting'>('loading');
  const [role, setRole] = useState<Role>('admin');
  const [adminName, setAdminName] = useState('Admin');
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      if (!data.session) {
        router.replace('/login');
        return;
      }
      // A leaver can read nothing, their own profile included: asked alongside it, and looked at first.
      const [gone, { data: profile }] = await Promise.all([
        isDeactivated(),
        supabase.from('profiles').select('role, full_name').eq('id', data.session.user.id).single(),
      ]);
      if (gone) {
        await supabase.auth.signOut();
        router.replace('/login?deactivated');
        return;
      }
      if (!active) return;
      if (profile?.role === 'employee' || !profile) {
        // Employees get their own mobile-first pages, never this dashboard.
        setStatus('redirecting');
        router.replace('/checkin');
        return;
      }
      setRole(profile.role as Role);
      setAdminName(profile.full_name || data.session.user.email?.split('@')[0] || 'Admin');
      setStatus('ready');
    });
    return () => {
      active = false;
    };
  }, [router]);

  if (!supabaseConfigured) {
    return <ConfigWarning />;
  }
  if (status !== 'ready') {
    return <div className="flex h-screen items-center justify-center text-slate-400">Loading…</div>;
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden print:h-auto print:overflow-visible">
      <ImpersonationBanner />
      <div className="flex flex-1 overflow-hidden print:overflow-visible">
        <div className="print:hidden" data-portal-hide>
          <Sidebar role={role} drawerOpen={drawerOpen} onCloseDrawer={() => setDrawerOpen(false)} />
        </div>
        <div className="flex flex-1 flex-col overflow-hidden print:overflow-visible">
          <div className="print:hidden">
            <TopBar title={title} eyebrow={eyebrow} onOpenMenu={() => setDrawerOpen(true)} adminName={adminName} role={role} />
          </div>
          <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 print:overflow-visible print:p-0">{children}</main>
        </div>
      </div>
    </div>
  );
}
