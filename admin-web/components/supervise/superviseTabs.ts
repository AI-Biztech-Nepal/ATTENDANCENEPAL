'use client';

import { useFormSetup } from '@/lib/useFormSetup';

// The attendant supervisor's pages. The turnaround, stock and safety pages are the ones Admin / HR use, for the supervisor's own outlet
// (EntryScope in components/kpi/EntryParts.tsx). No back link on them: the tabs are the way around.
export const SUPERVISE_SCOPE = { outlet: true, home: null };

/** Sign-off and Team, then the turnaround, stock and safety pages the company switched on, under the company's own names for them. */
export function useSuperviseTabs() {
  const { setup } = useFormSetup();
  const pages = [
    { form: 'turnaround', href: '/supervise/turnaround' },
    { form: 'stock', href: '/supervise/stock' },
    { form: 'safety', href: '/supervise/safety' },
  ] as const;
  return [
    { href: '/supervise', label: 'Sign-off' },
    { href: '/supervise/team', label: 'Team' },
    ...pages.filter(p => setup?.forms[p.form].on).map(p => ({ href: p.href, label: setup!.forms[p.form].name })),
  ];
}
