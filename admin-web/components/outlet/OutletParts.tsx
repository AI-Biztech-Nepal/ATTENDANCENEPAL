'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useOutletId } from '@/lib/outlet';
import { PageBody } from '@/components/employee/parts';

const TABS = [
  { href: '/outlet', label: 'Team' },
  { href: '/outlet/results', label: 'Results' },
  { href: '/outlet/audits', label: 'Audits' },
  { href: '/outlet/complaints', label: 'Complaints' },
];

/** Team, Results, Audits, Complaints: the outlet manager's pages. A person's page counts as Team. */
function OutletTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Outlet pages" className="flex flex-wrap gap-x-7 border-b border-slate-200">
      {TABS.map(t => {
        const on = pathname === t.href || (t.href === '/outlet' && pathname.startsWith('/outlet/team'));
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={on ? 'page' : undefined}
            className={`-mb-px inline-flex min-h-[48px] items-center border-b-[3px] px-0.5 text-sm ${on ? 'border-teal-700 font-extrabold text-teal-700' : 'border-transparent font-bold text-slate-600 hover:text-ink'}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The frame of every outlet page: only an outlet manager gets past it (the database refuses anyone else the data as well). */
export default function OutletPage({ children }: { children: React.ReactNode }) {
  const outletId = useOutletId();
  if (outletId === undefined) {
    return (
      <PageBody>
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      </PageBody>
    );
  }
  if (outletId === null) {
    return (
      <PageBody>
        <p role="alert" className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700 shadow-sm">
          This page is for outlet managers.
        </p>
      </PageBody>
    );
  }
  return (
    <PageBody>
      <div className="flex flex-col gap-4">
        <OutletTabs />
        {children}
      </div>
    </PageBody>
  );
}
