export type FamilyRole = 'admin' | 'member' | 'child';
export type FamilyCapability =
  | 'tasks.read'
  | 'tasks.write'
  | 'notes.read'
  | 'notes.write'
  | 'calendar.read'
  | 'calendar.write'
  | 'members.read'
  | 'shopping.read'
  | 'shopping.write'
  | 'family.manage'
  | 'finance.read'
  | 'finance.write';

const capabilities: Record<FamilyCapability, readonly FamilyRole[]> = {
  'shopping.read': ['admin', 'member'],
  'shopping.write': ['admin', 'member'],
  'tasks.read': ['admin', 'member', 'child'],
  'tasks.write': ['admin', 'member', 'child'],
  'notes.read': ['admin', 'member'],
  'notes.write': ['admin', 'member'],
  'calendar.read': ['admin', 'member'],
  'calendar.write': ['admin', 'member'],
  'members.read': ['admin', 'member'],
  'family.manage': ['admin'],
  'finance.read': ['admin', 'member'],
  'finance.write': ['admin', 'member'],
};

/** Task RLS and task_command limit children to assigned work and personal records. */
export function hasFamilyCapability(role: FamilyRole, capability: FamilyCapability): boolean {
  const allowedRoles = capabilities[capability];
  return Array.isArray(allowedRoles) && allowedRoles.includes(role);
}
