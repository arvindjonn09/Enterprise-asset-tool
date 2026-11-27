import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { migrateOffboarding } from '../src/lib/offboarding/offboarding-core.mjs';

const db = new Database(process.env.ASSETS_DB_PATH || 'data/assets.sqlite');
db.pragma('busy_timeout = 5000');
try {
  const company = db.prepare('select id,name from companies where slug=?').get(process.argv[2] || '');
  if (!company) throw new Error('Provide an existing organisation slug.');
  migrateOffboarding(db);
  const locations = db.prepare("select name from company_reference_items where company_id=? and type='location'").all(company.id);
  let added = 0;
  db.transaction(() => {
    for (const {name} of locations) {
      if (db.prepare('select 1 from asset_return_locations where company_id=? and location=? and address!=?').get(company.id,name,'')) continue;
      const address = `DRAFT — ${company.name} IT desk, ${name}. Building, street address and postcode to be confirmed.`;
      const link = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}`;
      db.prepare(`insert into asset_return_locations(company_id,location,address,link,is_draft) values (?,?,?,?,1)
        on conflict(company_id,location) do update set address=excluded.address,link=excluded.link,is_draft=1`).run(company.id,name,address,link);
      db.prepare(`insert into asset_audit_logs(id,company_id,actor_user_id,action,entity_type,entity_id,new_values,created_at)
        values (?,?,'system:location-setup','location_draft_added','location',?,?,?)`).run(randomUUID(),company.id,name,JSON.stringify({address,link,isDraft:true}),new Date().toISOString());
      added++;
    }
  })();
  console.log(JSON.stringify({organisation:company.name,draftsAdded:added,existingAddressesPreserved:true}));
} finally { db.close(); }
