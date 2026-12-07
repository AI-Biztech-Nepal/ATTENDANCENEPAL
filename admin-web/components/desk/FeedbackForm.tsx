'use client';

import { useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useOutletTeam } from '@/lib/outlet';
import { useMyEmployeeId } from '@/lib/useMyKpi';
import { nepalTodayIso } from '@/lib/shift';
import { emptyDraft, feedbackRow, validateFeedback, type FeedbackDraft } from '@/lib/customerFeedback';
import DatePicker from '@/components/DatePicker';
import { ENTRY_BOX, Field, FormMessages } from '@/components/kpi/EntryParts';

/** A paper customer feedback form typed in at the front desk. It goes in through front_desk_add_feedback(): the form and the guest's
 * name and phone are saved together, and nothing is shown back (the forms and the guest's details are for Admin / HR). */
export default function FeedbackForm() {
  const { team } = useOutletTeam();
  const today = useMemo(nepalTodayIso, []);
  const [draft, setDraft] = useState<FeedbackDraft>(() => emptyDraft(nepalTodayIso()));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  // Never the front desk themselves: the database refuses a form about yourself (20261207220000).
  const me = useMyEmployeeId();
  const people = team.filter(p => p.status === 'active' && p.id !== me);
  const set = (change: Partial<FeedbackDraft>) => setDraft(d => ({ ...d, ...change }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const problem = validateFeedback(draft, today);
    if (problem) {
      setError(problem);
      setNotice('');
      return;
    }
    setSaving(true);
    setError('');
    const row = feedbackRow(draft);
    const { error: saveError } = await supabase.rpc('front_desk_add_feedback', {
      p_employee: row.employee_id,
      p_given_on: row.given_on,
      p_reference: row.reference,
      p_rating: row.rating,
      p_recommend: row.recommend,
      p_comment: row.comment,
      p_guest_name: draft.guestName.trim(),
      p_guest_phone: draft.guestPhone.trim(),
      p_guest_email: draft.guestEmail.trim() || null,
    });
    setSaving(false);
    if (saveError) {
      setError(`Could not save: ${saveError.message}`);
      return;
    }
    setNotice(`Saved for ${people.find(p => p.id === draft.employeeId)?.name ?? 'the person'}.`);
    // Ready for the next paper form: the answers are cleared and the date stays.
    setDraft({ ...emptyDraft(draft.date) });
  }

  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field title="Served by" error="">
          <select value={draft.employeeId} onChange={e => set({ employeeId: e.target.value })} className={`${ENTRY_BOX} border-slate-300 pr-9`}>
            <option value="">Pick who served the customer</option>
            {people.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex min-w-0 flex-col gap-1.5 text-[13px] font-extrabold text-ink">
          Date of the visit
          <DatePicker value={draft.date} onChange={v => v !== draft.date && set({ date: v })} ariaLabel="Date of the visit" className="min-h-[44px] font-medium" />
        </div>
        <Field title="Customer's name" error="">
          <input value={draft.guestName} onChange={e => set({ guestName: e.target.value })} maxLength={100} className={`${ENTRY_BOX} border-slate-300`} />
        </Field>
        <Field title="Customer's phone number" error="">
          <input value={draft.guestPhone} onChange={e => set({ guestPhone: e.target.value })} inputMode="tel" maxLength={30} className={`${ENTRY_BOX} border-slate-300`} />
        </Field>
        <Field title="Customer's email (if given)" error="">
          <input value={draft.guestEmail} onChange={e => set({ guestEmail: e.target.value })} inputMode="email" maxLength={120} className={`${ENTRY_BOX} border-slate-300`} />
        </Field>
        <Field title="What it was for (if written)" error="">
          <input value={draft.reference} onChange={e => set({ reference: e.target.value })} maxLength={80} className={`${ENTRY_BOX} border-slate-300`} />
        </Field>
        <Field title="Service rating (1 to 5)" error="">
          <input value={draft.rating} onChange={e => set({ rating: e.target.value })} inputMode="numeric" maxLength={1} className={`${ENTRY_BOX} border-slate-300`} />
        </Field>
        <Field title="Would recommend us (0 to 10)" error="">
          <input value={draft.recommend} onChange={e => set({ recommend: e.target.value })} inputMode="numeric" maxLength={2} className={`${ENTRY_BOX} border-slate-300`} />
        </Field>
      </div>
      <Field title="Comment (no name or phone number)" error="">
        <textarea value={draft.comment} onChange={e => set({ comment: e.target.value })} maxLength={1000} rows={3} className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-ink" />
      </Field>
      <FormMessages error={error} notice={notice} />
      <div className="flex justify-end">
        <button type="submit" disabled={saving} className="min-h-[44px] rounded-[10px] bg-teal-700 px-6 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
