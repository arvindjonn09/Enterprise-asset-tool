import 'server-only';

import { getSessionUser, type UserRole } from '@/lib/auth/auth-store';

export type Permission =
  | 'manage_company_users'
  | 'create_incident'
  | 'add_incident_timeline'
  | 'convert_incident_to_knowledge'
  | 'create_relationship'
  | 'view_relationship'
  | 'submit_knowledge_review'
  | 'review_knowledge'
  | 'review_draft'
  | 'invite_user'
  | 'view_learning'
  | 'manage_learning'
  | 'create_learning_note'
  | 'edit_own_learning_note'
  | 'edit_company_learning_note'
  | 'review_learning_note'
  | 'view_work_notes'
  | 'create_work_note'
  | 'edit_own_work_note'
  | 'view_knowledge_base'
  | 'manage_knowledge_base'
  | 'view_asset_management'
  | 'manage_asset_records'
  | 'manage_asset_allocations'
  | 'manage_asset_reference_data'
  | 'export_asset_reports'
  | 'view_asset_audit'
  | 'view_asset_financials'
  | 'view_welcome_video'
  | 'manage_asset_financials'
  | 'view_cost_optimisation';

const permissionsByRole: Record<UserRole, Permission[]> = {
  company_admin: ['invite_user', 'manage_company_users', 'create_incident', 'add_incident_timeline', 'convert_incident_to_knowledge', 'submit_knowledge_review', 'review_knowledge', 'review_draft', 'create_relationship', 'view_relationship', 'view_learning', 'manage_learning', 'create_learning_note', 'edit_own_learning_note', 'edit_company_learning_note', 'review_learning_note', 'view_work_notes', 'create_work_note', 'edit_own_work_note', 'view_asset_management', 'manage_asset_records', 'manage_asset_allocations', 'manage_asset_reference_data', 'export_asset_reports', 'view_asset_audit', 'view_asset_financials', 'manage_asset_financials', 'view_cost_optimisation', 'view_welcome_video'],
  lead: ['create_incident', 'add_incident_timeline', 'convert_incident_to_knowledge', 'create_relationship', 'view_relationship', 'submit_knowledge_review', 'review_knowledge', 'review_draft', 'view_learning', 'manage_learning', 'create_learning_note', 'edit_own_learning_note', 'edit_company_learning_note', 'review_learning_note', 'view_work_notes', 'create_work_note', 'edit_own_work_note', 'view_asset_management', 'manage_asset_records', 'manage_asset_allocations', 'export_asset_reports', 'view_asset_financials', 'view_cost_optimisation', 'view_welcome_video'],
  engineer: ['create_incident', 'add_incident_timeline', 'convert_incident_to_knowledge', 'submit_knowledge_review', 'create_relationship', 'view_relationship', 'view_learning', 'manage_learning', 'create_learning_note', 'edit_own_learning_note', 'review_learning_note', 'view_work_notes', 'create_work_note', 'edit_own_work_note', 'view_asset_management', 'manage_asset_records', 'view_welcome_video'],
  read_only: ['view_relationship', 'view_learning', 'view_work_notes', 'view_asset_management', 'view_welcome_video'],
  auditor: ['view_relationship', 'view_learning', 'view_work_notes', 'view_asset_management', 'export_asset_reports', 'view_asset_audit', 'view_welcome_video'],
  it_team: ['view_asset_management', 'manage_asset_records', 'manage_asset_allocations', 'export_asset_reports', 'view_asset_financials', 'view_cost_optimisation', 'view_welcome_video'],
  financial: ['view_asset_financials', 'view_cost_optimisation', 'view_welcome_video'],
};

for (const role of ['company_admin', 'lead', 'engineer', 'it_team'] as const) {
  permissionsByRole[role].push('view_knowledge_base', 'manage_knowledge_base');
}

export const permissionMatrix = permissionsByRole;

export function roleHasPermission(role: UserRole, permission: Permission) {
  return permissionsByRole[role].includes(permission);
}

function getCookieValue(request: Request, name: string) {
  return request.headers
    .get('cookie')
    ?.split(';')
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.split('=')[1];
}

export function getApiUser(request: Request) {
  return getSessionUser(getCookieValue(request, 'asset_session'));
}

export function requirePermission(request: Request, permission: Permission) {
  const user = getApiUser(request);
  if (!user) {
    return { ok: false as const, status: 401, error: 'Login required.' };
  }

  if (!roleHasPermission(user.role, permission)) {
    return { ok: false as const, status: 403, error: 'Permission denied.' };
  }

  if (user.mustChangePassword) {
    return { ok: false as const, status: 403, error: 'Password change required.' };
  }

  if (!user.companyId) {
    return { ok: false as const, status: 403, error: 'Company context is required.' };
  }

  if (user.companyStatus !== 'active') {
    return { ok: false as const, status: 403, error: 'Company access is suspended.' };
  }

  return { ok: true as const, user };
}
