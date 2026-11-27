import 'server-only';
import { applyDirectoryUsers, directorySelect } from './microsoft-directory-core.mjs';
import type { getSessionUser } from '@/lib/auth/auth-store';
import { getCompanyBySlug } from '@/lib/auth/auth-store';
import { getDb, randomId } from '@/lib/database/assets-db';
import { assignAsset, migrateAssetManagementSchema } from '@/lib/assets/asset-management';
import { issueHandover } from '@/lib/operations/handovers';
import { migrateMicrosoftIntegrationSchema } from '@/lib/microsoft/microsoft-integration';
import { PublicError } from '@/lib/http/http-errors';
import { roleHasPermission } from '@/lib/auth/permissions';

type Actor = NonNullable<ReturnType<typeof getSessionUser>>;
export type M365User = { id: string; displayName: string; givenName?: string; surname?: string; mail?: string; userPrincipalName: string; department?: string; jobTitle?: string; officeLocation?: string; employeeId?: string; accountEnabled: boolean; userType?: string };
const select = directorySelect;

function checkCompany(actor: Actor) {
  if (!actor.companyId || getCompanyBySlug(process.env.MICROSOFT_COMPANY_SLUG || '')?.id !== actor.companyId) {
    throw new PublicError('Microsoft directory is not configured for this organisation.', 403);
  }
}

async function graphReader(actor: Actor) {
  checkCompany(actor);
  const tenant = process.env.MICROSOFT_TENANT_ID?.trim();
  const client = process.env.MICROSOFT_SYNC_CLIENT_ID?.trim();
  const secret = process.env.MICROSOFT_SYNC_CLIENT_SECRET;
  if (!tenant || !client || !secret) throw new PublicError('Microsoft directory credentials are missing. Configure the Microsoft sync credentials and restart the application.', 503);
  const response = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST', body: new URLSearchParams({ client_id: client, client_secret: secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  const token = await response.json();
  if (!response.ok || !token.access_token) throw new PublicError('Microsoft authentication failed. Check the sync credentials.', 502);
  return async (url: string) => {
    const parsed = new URL(url);
    if (parsed.origin !== 'https://graph.microsoft.com' || !/^\/(?:v1\.0\/users(?:\/|$)|(?:v1\.0|beta)\/deviceManagement\/managedDevices(?:\/|$))/.test(parsed.pathname)) throw new PublicError('Microsoft returned an invalid directory page.', 502);
    const result = await fetch(url, { headers: { authorization: `Bearer ${token.access_token}` }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (!result.ok) {
      const intune = parsed.pathname.includes('/managedDevices');
      const permission = /deviceConfigurationStates|deviceCompliancePolicyStates/.test(parsed.pathname) ? 'DeviceManagementConfiguration.Read.All' : intune ? 'DeviceManagementManagedDevices.Read.All' : 'User.Read.All';
      throw new PublicError(`Microsoft ${intune ? 'Intune' : 'directory'} request failed (${result.status}). ${result.status === 403 ? `Grant ${permission} as an Application permission with admin consent on the sync app registration.` : 'Please retry and check the Microsoft service and tenant licensing.'}`, 502);
    }
    return result.json();
  };
}

export async function listM365Users(actor: Actor) {
  if (!roleHasPermission(actor.role, 'view_asset_management')) throw new PublicError('Permission denied.', 403);
  const read = await graphReader(actor);
  const users: M365User[] = [];
  let next = `https://graph.microsoft.com/v1.0/users?$select=${select}&$top=999`;
  const visited = new Set<string>();
  while (next) {
    if (visited.has(next)) throw new PublicError('Microsoft returned a repeated directory page. Please retry.', 502);
    visited.add(next);
    const page = await read(next);
    if (!Array.isArray(page.value)) throw new PublicError('Microsoft returned an invalid directory response.', 502);
    users.push(...page.value);
    next = page['@odata.nextLink'] || '';
  }
  migrateAssetManagementSchema();
  migrateMicrosoftIntegrationSchema();
  const db = getDb();
  const sync = applyDirectoryUsers(db, actor.companyId, actor.id, users);
  return {
    sync,
    onboardings: db.prepare("select id,microsoft_object_id as userId,status from asset_onboardings where company_id=? and status not in ('completed','transferred')").all(actor.companyId),
    users: users.sort((a, b) => (a.displayName || a.userPrincipalName).localeCompare(b.displayName || b.userPrincipalName)),
    assets: db.prepare("select id,name as assetTag,upper(coalesce(serial_number,'')) as serialNumber,coalesce(model,'') as model, type as assetType, coalesce(brand,'') as brand from assets where company_id=? and status='Available' order by name").all(actor.companyId),
    assignments: db.prepare(`select e.entra_object_id as userId,a.id as assetId,a.name as assetTag from asset_allocations x
      join assets a on a.id=x.asset_id and a.company_id=x.company_id join asset_employees e on e.id=x.employee_id and e.company_id=x.company_id
      where x.company_id=? and x.returned_at is null and e.entra_object_id is not null`).all(actor.companyId),
    canAssign: roleHasPermission(actor.role, 'manage_asset_allocations'),
  };
}

export type IntuneRecord = Record<string, unknown>;
export type M365Details = { assignedAssets?: Array<{ assetId: string; assetTag: string; assetType: string; model: string; serialNumber: string }>; user?: IntuneRecord; devices?: IntuneRecord[]; device?: IntuneRecord; sections?: Array<{ title: string; items?: IntuneRecord[]; error?: string }>; devicesError?: string; fetchedAt: string };

async function graphCollection(read: Awaited<ReturnType<typeof graphReader>>, url: string) {
  const items: IntuneRecord[] = [];
  const visited = new Set<string>();
  let next = url;
  while (next) {
    if (visited.has(next)) throw new PublicError('Microsoft returned a repeated page. Please retry.', 502);
    visited.add(next);
    const page = await read(next);
    if (!Array.isArray(page.value)) throw new PublicError('Microsoft returned an invalid collection.', 502);
    items.push(...page.value);
    next = page['@odata.nextLink'] || '';
  }
  return items;
}

export async function getM365Details(actor: Actor, userId: string, deviceId?: string): Promise<M365Details> {
  if (!roleHasPermission(actor.role, 'view_asset_management')) throw new PublicError('Permission denied.', 403);
  const guid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  if (!guid.test(userId) || (deviceId !== undefined && !guid.test(deviceId))) throw new PublicError('Choose a valid Microsoft user or device.');
  const read = await graphReader(actor);
  const base = 'https://graph.microsoft.com/v1.0';
  const user = await read(`${base}/users/${userId}?$select=${select},companyName,city,state,country,postalCode,streetAddress,usageLocation,createdDateTime,employeeType,onPremisesSyncEnabled,onPremisesLastSyncDateTime`);
  migrateAssetManagementSchema();
  migrateMicrosoftIntegrationSchema();
  const assignedAssets = getDb().prepare(`select a.id as assetId,a.name as assetTag,a.type as assetType,
    coalesce(a.model,'') as model,upper(coalesce(a.serial_number,'')) as serialNumber
    from asset_allocations x join assets a on a.id=x.asset_id and a.company_id=x.company_id
    join asset_employees e on e.id=x.employee_id and e.company_id=x.company_id
    where x.company_id=? and e.entra_object_id=? and x.returned_at is null order by a.name`).all(actor.companyId, userId) as NonNullable<M365Details['assignedAssets']>;
  const fetchedAt = new Date().toISOString();
  let devices: IntuneRecord[];
  try { devices = await graphCollection(read, `${base}/users/${userId}/managedDevices`); }
  catch (error) {
    if (deviceId) throw error;
    return { user, assignedAssets, devicesError: error instanceof PublicError ? error.message : 'Unable to load Intune devices. Please retry.', fetchedAt };
  }
  if (!deviceId) return { user, assignedAssets, devices, fetchedAt };
  // Verify the device belongs to this user's Intune relationship before reading its details.
  if (!devices.some(device => device.id === deviceId)) throw new PublicError('Device is not associated with this Microsoft user.', 404);
  const deviceUrl = `${base}/deviceManagement/managedDevices/${deviceId}`;
  const device = await read(deviceUrl);
  const sections = await Promise.all([
    ['Detected applications', `${deviceUrl.replace('/v1.0/', '/beta/')}/detectedApps`],
    ['Configuration profiles', `${deviceUrl}/deviceConfigurationStates`],
    ['Compliance policies', `${deviceUrl}/deviceCompliancePolicyStates`],
    ['Extended hardware and inventory (preview)', deviceUrl.replace('/v1.0/', '/beta/')],
  ].map(async ([title, relationship]) => {
    try { return { title, items: title === 'Extended hardware and inventory (preview)' ? [await read(relationship)] : await graphCollection(read, relationship) }; }
    catch (error) { return { title, error: error instanceof PublicError ? error.message : 'This section could not be loaded. Please retry.' }; }
  }));
  return { device, sections, fetchedAt };
}

export async function assignM365Assets(input: Record<string, unknown>, actor: Actor) {
  if (!roleHasPermission(actor.role, 'manage_asset_allocations')) throw new PublicError('Permission denied.', 403);
  if (typeof input.userId !== 'string' || !/^[a-f0-9-]{36}$/i.test(input.userId)) throw new PublicError('Choose a valid Microsoft user.');
  const assetIds = Array.isArray(input.assetIds) ? input.assetIds : [input.assetId];
  if (!assetIds.length || assetIds.length > 100 || assetIds.some(id => typeof id !== 'string' || !id.trim()) || new Set(assetIds).size !== assetIds.length) throw new PublicError('Choose 1–100 distinct instock assets.');
  for (const field of ['assignedAt', 'expectedReturnAt']) {
    const value = input[field];
    if (value && (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) throw new PublicError('Choose a valid date.');
  }
  if (input.expectedReturnAt && String(input.expectedReturnAt) < String(input.assignedAt || new Date().toISOString().slice(0, 10))) throw new PublicError('Expected return date cannot be before assignment date.');
  if (input.conditionAtAssignment && !['New','Good','Fair','Damaged','Unusable'].includes(String(input.conditionAtAssignment))) throw new PublicError('Choose a valid condition.');
  const read = await graphReader(actor);
  const user: M365User = await read(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(input.userId)}?$select=${select}`);
  if (user.id !== input.userId || user.accountEnabled !== true) throw new PublicError('Only an enabled Microsoft account can receive assets.');
  migrateAssetManagementSchema();
  migrateMicrosoftIntegrationSchema();
  const db = getDb();
  return db.transaction(() => {
    for (const assetId of assetIds) if (!db.prepare("select 1 from assets where id=? and company_id=? and status='Available'").get(assetId, actor.companyId)) throw new PublicError('Every selected asset must still be instock.');
    applyDirectoryUsers(db, actor.companyId, actor.id, [user]);
    const email = (user.mail || user.userPrincipalName || '').trim().toLowerCase();
    const employeeNumber = user.employeeId?.trim() || `M365-${user.id}`;
    const matches = db.prepare(`select id,entra_object_id as entraId from asset_employees where company_id=? and
      (entra_object_id=? or (lower(work_email)=? and ?!='') or lower(employee_id)=lower(?))`).all(actor.companyId, user.id, email, email, employeeNumber) as Array<{ id: string; entraId: string | null }>;
    if (matches.length > 1 || (matches[0]?.entraId && matches[0].entraId !== user.id)) throw new PublicError('Employee identity conflict. Review the local employee links in Administration before assigning.');
    let employeeId = matches[0]?.id;
    const now = new Date().toISOString();
    if (!employeeId) {
      employeeId = randomId('employee');
      db.prepare(`insert into asset_employees (id,company_id,employee_id,employment_type,first_name,last_name,full_name,work_email,department,location,job_title,status,entra_object_id,created_by,updated_by,created_at,updated_at)
        values (?,?,?,'Full-time',?,?,?,?,?,?,?,'Active',?,?,?,?,?)`).run(employeeId, actor.companyId, employeeNumber,
        user.givenName || user.displayName || user.userPrincipalName, user.surname || '', user.displayName || user.userPrincipalName,
        email || null, user.department || null, user.officeLocation || null, user.jobTitle || null, user.id, actor.id, actor.id, now, now);
    } else if (!matches[0].entraId) {
      db.prepare('update asset_employees set entra_object_id=?,updated_by=?,updated_at=?,version=version+1 where id=? and company_id=?').run(user.id, actor.id, now, employeeId, actor.companyId);
    }
    // All custody changes stay local; Graph is used only to read directory users.
    const assignments = assetIds.map(assetId => assignAsset({ assetId, employeeId, assignedAt: input.assignedAt, expectedReturnAt: input.expectedReturnAt, conditionAtAssignment: input.conditionAtAssignment, accessoriesIssued: input.accessoriesIssued, handoverNotes: input.handoverNotes }, actor));
    const handover = issueHandover(employeeId, assignments.map(item => item.id), { delivery: 'in_person', location: '', notes: typeof input.handoverNotes === 'string' ? input.handoverNotes.trim().slice(0, 2000) : '' }, actor);
    return { assignments, handover };
  })();
}
