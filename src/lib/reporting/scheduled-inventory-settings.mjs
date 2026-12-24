// The worker rechecks the same organisation and report permissions just before delivery.
export function eligibleInventoryRecipients(db, companyId, report) {
  const withoutFinancials = !report.columns.includes("cost") && !report.columns.includes("value");
  return db.prepare(`
    select lower(trim(email)) as email, trim(first_name || ' ' || last_name) as name
    from users
    where company_id = ? and status = 'active' and must_change_password = 0 and email_verified_at is not null
      and (role in ('company_admin', 'lead', 'it_team') or (? and role = 'auditor'))
      and (auth_provider <> 'entra' or (
        entra_object_id is not null and (
          select event.action from audit_logs event where event.company_id = users.company_id
            and event.target_type = 'user' and event.target_id = users.id
            and ((event.action = 'assets_entra_login_success' and event.actor_user_id = users.id)
              or (event.action = 'user_details_changed' and
                json_extract(case when json_valid(event.metadata) then event.metadata else '{}' end, '$.emailChanged') = 1))
          order by event.created_at desc, event.rowid desc limit 1
        ) = 'assets_entra_login_success'
      ))
    order by first_name, last_name, email
  `).all(companyId, Number(withoutFinancials)).filter(row =>
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z0-9-]+$/i.test(row.email)
  );
}
