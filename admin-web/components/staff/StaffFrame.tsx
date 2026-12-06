'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { staffRoleLabel, useStaffRole, type StaffRole } from '@/lib/staffRole';
import { PageBody } from '@/components/employee/parts';

/** The frame of a role's pages (front desk, attendant supervisor, finance): only a person with that role gets past it (the database
 * refuses anyone else the data as well). `tabs` is the page's own row of links; the first is the role's home page. */
export default function StaffFrame({ role, tabs, children }: { role: StaffRole; tabs: { href: string; label: string }[]; children: React.ReactNode }) {
  const mine = useStaffRole();
  const pathname = usePathname();
  if (mine === undefined) {
    return (
      <PageBody>
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      </PageBody>
    );
  }
  if (mine !== role) {
    return (
      <PageBody>
        <p role="alert" className="m-0 rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm font-semibold text-slate-700 shadow-sm">
          This page is for the {staffRoleLabel(role)?.toLowerCase()}.
        </p>
      </PageBody>
    );
  }
  return (
    <PageBody>
      <div className="flex flex-col gap-4">
        {tabs.length > 1 && (
          <nav aria-label={`${staffRoleLabel(role)} pages`} className="flex flex-wrap gap-x-7 border-b border-slate-200">
            {tabs.map((t, i) => {
              const on = i === 0 ? pathname === t.href : pathname === t.href || pathname.startsWith(`${t.href}/`);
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
        )}
        {children}
      </div>
    </PageBody>
  );
}
