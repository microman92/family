import { AccessPage } from '@/_pages/access';
import {
  createAuthClient,
  createFamily,
  getSupabaseConfig,
  signOut,
} from '@/server/auth/index.server';
import { redirect } from 'next/navigation';
import { getRememberedInvite } from '@/server/auth/invite-cookie';

export const metadata = { title: 'Создание семьи' };
export default async function Page() {
  let account: string | undefined;
  if (getSupabaseConfig()) {
    const client = await createAuthClient(false);
    const {
      data: { user },
    } = await client.auth.getUser();
    if (!user) redirect('/login');
    const { data: membership, error } = await client
      .from('family_members')
      .select('id')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle();
    if (error) throw new Error('Не удалось проверить семейное пространство');
    if (membership) redirect('/dashboard');
    const invite = await getRememberedInvite();
    if (invite) redirect(invite);
    const username = user.user_metadata?.preferred_username;
    account = typeof username === 'string' && username.trim() ? `@${username.trim()}` : user.email;
  }
  return (
    <AccessPage
      kind="onboarding"
      action={createFamily}
      configured={!!getSupabaseConfig()}
      account={account}
      switchAccount={signOut}
    />
  );
}
