import 'server-only';
import { PublicError } from '@/lib/http/http-errors';
import { getDb } from '@/lib/database/assets-db';
import { migrateOffboarding } from '../offboarding/offboarding-core.mjs';
import { migrateLocationHierarchy } from '@/core/database/migrations/location-hierarchy';

export function returnLocationDetails(input: Record<string, unknown>) {
  const text = (key: string) => typeof input[key] === 'string' ? input[key].trim() : '';
  const address = text('address'), link = text('link'), facilitiesEmail = text('facilitiesEmail');
  const isDraft = input.isDraft === true || input.isDraft === 'on';
  if ((!address || !link) && !isDraft) throw new PublicError('Enter the location address and access / map link, or save as a draft.');
  if (address.length > 2000 || link.length > 2000) throw new PublicError('Location details must be 2,000 characters or fewer.');
  try { if (link && !['http:', 'https:'].includes(new URL(link).protocol)) throw new Error(); }
  catch { throw new PublicError('Use a valid http or https location link.'); }
  if (facilitiesEmail && (facilitiesEmail.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(facilitiesEmail))) throw new PublicError('Enter a valid facilities email.');
  const hierarchy = ['region', 'country', 'area'].some(key => key in input)
    ? {region: text('region') || 'APAC', country: text('country'), area: text('area')} : null;
  if (hierarchy && Object.values(hierarchy).some(value => value.length > 100)) throw new PublicError('Region, country and state / place must be 100 characters or fewer.');
  if (hierarchy?.area && !hierarchy.country) throw new PublicError('Enter a country before adding a state / place.');
  return { address, link, facilitiesEmail, isDraft, ...(hierarchy || {}) };
}

export function storeReturnLocation(companyId: string, location: string, details: ReturnType<typeof returnLocationDetails>) {
  const db = getDb();
  migrateOffboarding(db);
  migrateLocationHierarchy(db);
  if ('region' in details) db.prepare(`insert into company_location_hierarchy(company_id,location,region,country,area) values (?,?,?,?,?)
    on conflict(company_id,location) do update set region=excluded.region,country=excluded.country,area=excluded.area`)
    .run(companyId,location,details.region,details.country,details.area);
  db.prepare(`insert into asset_return_locations(company_id,location,address,link,facilities_email,is_draft) values (?,?,?,?,?,?)
    on conflict(company_id,location) do update set address=excluded.address,link=excluded.link,facilities_email=excluded.facilities_email,is_draft=excluded.is_draft`)
    .run(companyId,location,details.address,details.link,details.facilitiesEmail,details.isDraft?1:0);
}
