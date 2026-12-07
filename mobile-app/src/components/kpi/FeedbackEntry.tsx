import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase } from '../../lib/supabase';
import { nepalTodayIso } from '../../lib/shift';
import { emptyDraft, feedbackRow, validateFeedback, type FeedbackDraft } from '../../lib/customerFeedback';
import DatePicker from '../DatePicker';
import { Button } from './KpiUi';
import { Field, PickerField } from './FormParts';
import { EntryCard, FormGate, FormMessages, useStaffAndOutlets } from './EntryKit';

// A paper customer feedback form typed in at the front desk, the same as admin-web/components/desk/FeedbackForm.tsx. It goes in through front_desk_add_feedback():
// the form and the guest's name and phone are saved together, and nothing is shown back (the forms and the guest's details are for Admin / HR).
export default function FeedbackEntry() {
  return <FormGate form="feedback">{() => <Form />}</FormGate>;
}

function Form() {
  const { people, canPick } = useStaffAndOutlets(true);
  const today = useMemo(nepalTodayIso, []);
  const [draft, setDraft] = useState<FeedbackDraft>(() => emptyDraft(nepalTodayIso()));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (change: Partial<FeedbackDraft>) => {
    setDraft(d => ({ ...d, ...change }));
    setNotice('');
  };

  async function save() {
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
    const name = people.find(p => p.id === draft.employeeId)?.name ?? 'the person';
    // Ready for the next paper form: the answers are cleared and the date stays.
    setDraft(emptyDraft(draft.date));
    setNotice(`Saved for ${name}.`);
  }

  return (
    <EntryCard title="New customer feedback form">
      <PickerField
        label="Served by"
        value={draft.employeeId}
        options={people.filter(p => p.status === 'active' && canPick(p.id)).map(p => ({ id: p.id, label: p.name }))}
        onChange={v => set({ employeeId: v })}
        placeholder="Pick who served the customer"
      />
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 13, fontWeight: '800', color: '#0f172a' }}>Date of the visit</Text>
        <DatePicker value={draft.date} onChange={v => v !== draft.date && set({ date: v })} />
      </View>
      <Field label="Customer's name" value={draft.guestName} onChange={v => set({ guestName: v })} maxLength={100} />
      <Field label="Customer's phone number" value={draft.guestPhone} onChange={v => set({ guestPhone: v })} keyboard="phone-pad" maxLength={30} />
      <Field label="Customer's email" value={draft.guestEmail} onChange={v => set({ guestEmail: v })} keyboard="email-address" maxLength={120} optional />
      <Field label="What it was for" value={draft.reference} onChange={v => set({ reference: v })} maxLength={80} optional />
      <Field label="Service rating (1 to 5)" value={draft.rating} onChange={v => set({ rating: v })} keyboard="number-pad" maxLength={1} optional />
      <Field label="Would recommend us (0 to 10)" value={draft.recommend} onChange={v => set({ recommend: v })} keyboard="number-pad" maxLength={2} optional />
      <Field label="Comment (no name or phone number)" value={draft.comment} onChange={v => set({ comment: v })} multiline maxLength={1000} optional />
      <FormMessages error={error} notice={notice} />
      <Button label={saving ? 'Saving…' : 'Save'} onPress={save} busy={saving} />
    </EntryCard>
  );
}
