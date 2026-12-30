import Link from 'next/link';
import {
  InvitationForm,
  RevokeInvitation,
  ChildProfileForm,
  RemoveMember,
  MemberRoleForm,
  FamilyTitleForm,
} from '@/features/family';
import { Button, PageHeading } from '@/shared/ui';
import type { InviteState, AuthState } from '@/shared/lib/auth';
import styles from './family-page.module.scss';

type Member = {
  member_id: string;
  user_id: string;
  role: 'admin' | 'member' | 'child';
  title: 'king' | 'queen' | 'prince' | 'princess' | null;
  display_name: string;
  created_at: string;
};
type Invite = {
  id: string;
  role: 'member' | 'child';
  expires_at: string;
  status: 'accepted' | 'revoked' | 'expired' | 'active';
};
const roleNames = { admin: 'Администратор', member: 'Участник', child: 'Ребёнок' };
const titles = {
  king: 'Король семьи',
  queen: 'Королева семьи',
  prince: 'Принц семьи',
  princess: 'Принцесса семьи',
};

export function FamilyPage({
  birthdays,
  name,
  members,
  invites,
  isAdmin,
  botConfigured,
  createInvite,
  revokeInvite,
  currentUser,
  childProfiles,
  addChild,
  removeMember,
  changeMemberRole,
  setFamilyTitle,
}: {
  birthdays: Record<string, string>;
  name: string;
  members: Member[];
  invites: Invite[];
  isAdmin: boolean;
  botConfigured: boolean;
  createInvite: (state: InviteState, data: FormData) => Promise<InviteState>;
  revokeInvite: (id: string) => Promise<AuthState>;
  currentUser: string;
  childProfiles: { id: string; display_name: string; title: 'prince' | 'princess' | null }[];
  addChild: (state: AuthState, data: FormData) => Promise<AuthState>;
  removeMember: (id: string) => Promise<AuthState>;
  changeMemberRole: (id: string, state: AuthState, data: FormData) => Promise<AuthState>;
  setFamilyTitle: (
    id: string,
    type: 'member' | 'child_profile',
    state: AuthState,
    data: FormData,
  ) => Promise<AuthState>;
}) {
  const birthday = (id: string) => (
    <Link className={styles.birthday} href={'/calendar?scope=family&subject=' + id}>
      День рождения{birthdays[id] ? ' · ' + birthdays[id] : ''}
    </Link>
  );
  const activeIds = invites
    .filter((invite) => invite.status === 'active')
    .map((invite) => invite.id);
  return (
    <div className={styles.page}>
      <PageHeading title="Семья" description={name}>
        {isAdmin && (
          <Button asChild>
            <a href="#family-invite">Пригласить</a>
          </Button>
        )}
      </PageHeading>
      <section className={styles.panel}>
        <h2>
          Участники <span className={styles.count}>{members.length}</span>
        </h2>
        <ul className={styles.list}>
          {members.map((member) => (
            <li key={member.member_id} className={styles.memberRow}>
              <div className={styles.memberIdentity}>
                <span className={styles.initial} aria-hidden="true">
                  {member.display_name.slice(0, 1).toLocaleUpperCase('ru')}
                </span>
                <span>{member.display_name}</span>
                <small>{member.title ? titles[member.title] : 'Титул не выбран'}</small>
                {birthday(member.member_id)}
              </div>
              {isAdmin && (
                <div className={styles.memberActions}>
                  <FamilyTitleForm
                    key={`${member.role}:${member.title ?? 'none'}`}
                    name={member.display_name}
                    child={member.role === 'child'}
                    title={member.title}
                    action={setFamilyTitle.bind(null, member.member_id, 'member')}
                  />
                  <MemberRoleForm
                    key={member.role}
                    name={member.display_name}
                    role={member.role}
                    action={changeMemberRole.bind(null, member.member_id)}
                  />
                </div>
              )}
              {(isAdmin || member.user_id === currentUser) && (
                <div className={styles.memberRemove}>
                  <RemoveMember
                    self={member.user_id === currentUser}
                    action={removeMember.bind(null, member.member_id)}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
        {childProfiles.length > 0 && (
          <>
            <h3>Профили без входа</h3>
            <ul className={styles.list}>
              {childProfiles.map((profile) => (
                <li key={profile.id}>
                  <span>
                    {profile.display_name}
                    <small>
                      {profile.title ? titles[profile.title] : 'Титул не выбран'} · без аккаунта
                    </small>
                    {birthday(profile.id)}
                  </span>
                  {isAdmin && (
                    <FamilyTitleForm
                      key={profile.title ?? 'none'}
                      name={profile.display_name}
                      child
                      title={profile.title}
                      action={setFamilyTitle.bind(null, profile.id, 'child_profile')}
                    />
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {isAdmin && (
        <div className={styles.management}>
          <InvitationForm activeIds={activeIds} action={createInvite} enabled={botConfigured} />
          <ChildProfileForm action={addChild} />
        </div>
      )}
      {isAdmin && (
        <section className={styles.panel}>
          <h2>Приглашения</h2>
          {invites.length === 0 ? (
            <p>Приглашений пока нет.</p>
          ) : (
            <ul className={styles.list}>
              {invites.map((invite) => {
                const status =
                  invite.status === 'accepted'
                    ? 'Принято'
                    : invite.status === 'revoked'
                      ? 'Отозвано'
                      : invite.status === 'expired'
                        ? 'Срок истёк'
                        : `До ${new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Tashkent' }).format(new Date(invite.expires_at))}`;
                return (
                  <li key={invite.id}>
                    <span>
                      {roleNames[invite.role]} <small>{status}</small>
                    </span>
                    {invite.status === 'active' && (
                      <RevokeInvitation action={revokeInvite.bind(null, invite.id)} />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
