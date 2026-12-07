import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin, recordLoginChange, supabaseAdminConfigured } from '@/lib/supabase-admin';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  if (!supabaseAdminConfigured) {
    return NextResponse.json(
      { error: 'Server is missing SUPABASE_SERVICE_ROLE_KEY. Ask the app owner to set it in Vercel.' },
      { status: 500 }
    );
  }

  const authHeader = req.headers.get('authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '');
  if (!token) {
    return NextResponse.json({ error: 'Missing session token.' }, { status: 401 });
  }

  const admin = getSupabaseAdmin();

  // Verify the caller is a signed-in admin/HR before doing anything privileged.
  const { data: callerData, error: callerError } = await admin.auth.getUser(token);
  if (callerError || !callerData.user) {
    return NextResponse.json({ error: 'Invalid or expired session.' }, { status: 401 });
  }
  const { data: callerProfile } = await admin
    .from('profiles')
    .select('role, company_id')
    .eq('id', callerData.user.id)
    .single();
  if (callerProfile?.role !== 'admin' && callerProfile?.role !== 'hr') {
    return NextResponse.json({ error: 'Only admin/HR can change a login username.' }, { status: 403 });
  }
  // The server's key is not held to the database's rules for leavers, so it is asked here.
  if ((await admin.rpc('login_deactivated', { p_user: callerData.user.id })).data === true) {
    return NextResponse.json({ error: 'This account has been deactivated.' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const employeeId = typeof body?.employeeId === 'string' ? body.employeeId : null;
  const email = typeof body?.email === 'string' ? body.email.trim() : '';
  if (!employeeId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'employeeId and a valid email are required.' }, { status: 400 });
  }

  const { data: employee } = await admin.from('employees').select('id, company_id').eq('id', employeeId).single();
  if (!employee || employee.company_id !== callerProfile.company_id) {
    return NextResponse.json({ error: 'This employee has no login to update.' }, { status: 404 });
  }

  const { data: link, error: linkError } = await admin
    .from('profiles')
    .select('id, role')
    .eq('employee_id', employeeId)
    .maybeSingle();
  if (linkError || !link) {
    return NextResponse.json({ error: 'This employee has no login to update.' }, { status: 404 });
  }
  // HR is held to rules about its own attendance; taking over another HR's or the Admin's login would get round them.
  if (callerProfile.role === 'hr' && link.id !== callerData.user.id && (link.role === 'hr' || link.role === 'admin')) {
    return NextResponse.json({ error: 'Only the Admin can change the sign-in email of an HR or Admin login.' }, { status: 403 });
  }

  // The email it had, for the audit log.
  const { data: before } = await admin.auth.admin.getUserById(link.id);
  const { error: updateError } = await admin.auth.admin.updateUserById(link.id, { email });
  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 400 });
  }
  const oldEmail = before?.user?.email;
  if (oldEmail?.toLowerCase() !== email.toLowerCase()) {
    await recordLoginChange(admin, callerData.user.id, link.id, 'update', { sign_in_email: { from: oldEmail, to: email } });
  }

  return NextResponse.json({ ok: true });
}
