'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useConfirm } from '@/components/ConfirmDialog';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { monthDateRange, todayAnchor } from '@/lib/calendar';
import { setupRow, type FormSetup } from '@/lib/kpiForms';
import type { FormChoices } from '@/lib/kpiRoles';
import type { KpiSettings } from '@/lib/kpiSettings';
import { readyItems, readyQuestion, readyWork, rolesToMake } from '@/lib/readyRoles';
import type { RoleSetup } from '@/lib/useKpiRoles';

/** "Add ready-made spa roles": shown to an admin of a company set up as a spa while a ready role is missing. It saves what is
 * missing one step at a time; run again after a failure, it carries on from what is there. */
export default function ReadyRoles({ data, setup, settings, onDone, className }: {
  data: RoleSetup;
  setup: FormSetup | null;
  settings: KpiSettings;
  /** Reload the page, with a line saying what was added, or what went wrong (the page holds it: its parts change as roles appear). */
  onDone: (notice: string, error: string) => void;
  className: string;
}) {
  const confirm = useConfirm();
  const { system } = useCalendarSystem();
  const [saving, setSaving] = useState(false);
  if (setup?.type !== 'spa' || !data.isAdmin || rolesToMake(data.roles, data.plans).length === 0) return null;

  async function add() {
    if (saving || !setup) return;
    const work = readyWork(data.roles, data.plans, data.people, setup, data.checklists);
    if (!(await confirm(readyQuestion(work), { title: 'Add the ready-made roles?', confirmLabel: 'Add them', cancelLabel: 'Not now' }))) return;
    setSaving(true);
    onDone('', '');
    const stop = (what: string, e: { message: string } | null) => {
      setSaving(false);
      onDone('', `Could not add ${what}: ${e?.message ?? 'nothing was saved'}. Try again to carry on.`);
    };
    if (work.setup) {
      const saved = await supabase.from('kpi_form_setup').upsert(setupRow(work.setup), { onConflict: 'company_id' }).select('company_id');
      if (!saved.data?.length) return stop('the forms', saved.error);
    }
    const lists: FormChoices['checklists'] = [...data.checklists];
    for (const { name, who, once_per, items } of work.lists) {
      const made = await supabase.from('kpi_checklists').insert({ name, who, once_per, items }).select('kind');
      const kind = made.data?.[0]?.kind as string | undefined;
      if (!kind) return stop(`the checklist "${name}"`, made.error);
      lists.push({ kind, name, once_per });
    }
    const from = monthDateRange(system, todayAnchor()).start;
    for (const { ready, existing, titles } of work.roles) {
      let id = existing?.id;
      if (!id) {
        const made = await supabase.from('kpi_roles').insert({ name: ready.name, job_titles: titles }).select('id');
        id = made.data?.[0]?.id as string | undefined;
        if (!id) return stop(`the role "${ready.name}"`, made.error);
      }
      const plan = await supabase
        .from('kpi_role_plans')
        .upsert({ role_id: id, applies_from: from, items: readyItems(ready, lists, settings, work.setup ?? setup) }, { onConflict: 'role_id,applies_from' })
        .select('role_id');
      if (!plan.data?.length) return stop(`the KPIs of "${ready.name}"`, plan.error);
    }
    setSaving(false);
    onDone(`Added ${work.roles.length} ${work.roles.length === 1 ? 'role' : 'roles'}. Open each one to set its targets and check its job titles.`, '');
  }

  return (
    <button type="button" onClick={add} disabled={saving} className={className}>
      {saving ? 'Adding…' : 'Add ready-made spa roles'}
    </button>
  );
}
