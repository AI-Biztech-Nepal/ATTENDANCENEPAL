// A person who has left cannot use the app: the database refuses their login (20261201300000_leavers.sql). This is how the app
// finds out, to say so and sign them out. Same file as admin-web/lib/deactivated.ts.

import { supabase } from './supabase';

export const DEACTIVATED_MESSAGE = 'This account has been deactivated. Ask your admin.';

/** True when the signed-in person has left. False when it cannot be told (offline, or the database file has not been run). */
export async function isDeactivated(): Promise<boolean> {
  const { data, error } = await supabase.rpc('my_login_deactivated');
  // The check made before every request refuses this question too, in these words. (A "function not found" error also
  // contains "deactivated", in the function's name.)
  if (error) return error.message === 'This account has been deactivated';
  return data === true;
}
