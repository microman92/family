import { invitationStatus } from '@/shared/lib/auth';
import { SectionPage } from '@/_pages/section';
import { FamilyPage } from '@/_pages/family';
import {
  createAuthClient,
  createInvite,
  revokeInvite,
  getSupabaseConfig,
  isTelegramInviteConfigured,
  addChild,
  removeMember,
  changeMemberRole,
  setFamilyTitle,
} from '@/server/auth/index.server';
import { redirect } from 'next/navigation';
import { z } from 'zod';

export const metadata = { title: 'Семья' };
export default async function Page() {
  if (!getSupabaseConfig()) return <SectionPage section="family" />;
  const client = await createAuthClient(false);
  const {
    data: { user },
    error: userError,
  } = await client.auth.getUser();
  if (userError || !user) redirect('/login');
  const { data: membership, error: membershipError } = await client
    .from('family_members')
    .select('family_id,role')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();
  if (membershipError) throw new Error('Не удалось загрузить семью');
  if (!membership) redirect('/onboarding');
  const [{ data: family, error: familyError }, { data: roster, error: rosterError }] =
    await Promise.all([
      client.from('families').select('name').eq('id', membership.family_id).single(),
      client.rpc('family_roster'),
    ]);
  if (familyError || rosterError || !family) throw new Error('Не удалось загрузить участников');
  const members = z
    .array(
      z.object({
        member_id: z.uuid(),
        user_id: z.uuid(),
        role: z.enum(['admin', 'member', 'child']),
        display_name: z.string(),
        created_at: z.string(),
      }),
    )
    .parse(roster);
  const { data: titlesData, error: titlesError } = await client
    .from('family_members')
    .select('id,title')
    .eq('family_id', membership.family_id)
    .eq('status', 'active');
  if (titlesError) throw new Error('Не удалось загрузить титулы');
  const titles = z
    .array(
      z.object({ id: z.uuid(), title: z.enum(['king', 'queen', 'prince', 'princess']).nullable() }),
    )
    .parse(titlesData);
  const membersWithTitles = members.map((member) => ({
    ...member,
    title: titles.find((title) => title.id === member.member_id)?.title ?? null,
  }));
  const isAdmin = membership.role === 'admin';
  let invites: {
    id: string;
    role: 'member' | 'child';
    expires_at: string;
    accepted_at: string | null;
    revoked_at: string | null;
  }[] = [];
  const { data: childrenData, error: childrenError } = await client
    .from('member_profiles')
    .select('id,display_name,title')
    .eq('family_id', membership.family_id)
    .is('linked_member_id', null);
  if (childrenError) throw new Error('Не удалось загрузить профили');
  const childProfiles = z
    .array(
      z.object({
        id: z.uuid(),
        display_name: z.string(),
        title: z.enum(['prince', 'princess']).nullable(),
      }),
    )
    .parse(childrenData);
  if (isAdmin) {
    const { data, error } = await client
      .from('family_invites')
      .select('id,role,expires_at,accepted_at,revoked_at')
      .eq('family_id', membership.family_id)
      .order('created_at', { ascending: false });
    if (error) throw new Error('Не удалось загрузить приглашения');
    invites = z
      .array(
        z.object({
          id: z.uuid(),
          role: z.enum(['member', 'child']),
          expires_at: z.string(),
          accepted_at: z.string().nullable(),
          revoked_at: z.string().nullable(),
        }),
      )
      .parse(data);
  }
  const { data: birthdays } = await client
    .from('calendar_events')
    .select('start_day,subject_member_id,subject_member_profile_id')
    .eq('family_id', membership.family_id)
    .eq('event_kind', 'birthday');
  const dates: Record<string, string> = {};
  for (const row of birthdays ?? []) {
    const id = row.subject_member_id ?? row.subject_member_profile_id;
    if (id) dates[id] = row.start_day.slice(5).split('-').reverse().join('.');
  }
  return (
    <FamilyPage
      birthdays={dates}
      name={family.name}
      members={membersWithTitles}
      invites={invites.map((invite) => ({ ...invite, status: invitationStatus(invite) }))}
      isAdmin={isAdmin}
      botConfigured={isTelegramInviteConfigured()}
      createInvite={createInvite}
      revokeInvite={revokeInvite}
      currentUser={user.id}
      childProfiles={childProfiles}
      addChild={addChild}
      removeMember={removeMember}
      changeMemberRole={changeMemberRole}
      setFamilyTitle={setFamilyTitle}
    />
  );
}
