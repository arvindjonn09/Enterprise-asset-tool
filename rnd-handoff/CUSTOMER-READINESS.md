# Customer readiness assessment

## Custody candidate update

**Ready for isolated bug testing. Customer distribution remains on HOLD.** The candidate adds the local custody patch to base `48e6185`. Archive SHA-256 is `36ce82ce9845a5ac4ada70b8b22ab920403b5df3cac05f1259cde15e4d4265c5`. The offline Next.js build passed. Independent QA verified the archive and authenticated the synthetic administrator through the login API and profile endpoint.

QA reproduced reassignment of an unusable asset on the baseline. On the candidate, explicit Available returns of Unusable and Not working equipment both returned HTTP 400 and preserved custody. Omitting status routed an unusable return to In Repair. A Good return became Available. A repeated return added no history. A synthetic historical Available/Unusable item was unavailable in bulk preview and rejected by both individual and bulk assignment. Historical status-only totals still need reconciliation. These are API results. Full browser acceptance and the remaining customer release criteria below are pending.

The partial return also preserved the second device's active custody record. Dispatch and spreadsheet import received source review only.

Use [the test-device instructions](RND-BUG-TESTING.md) for a fresh local test. Rollback for disposable testing is to start fresh from the retained baseline archive. A state-preserving upgrade and rollback rehearsal is still required before customer distribution.

## Original baseline assessment

**Decision on 19 December 2026: HOLD for customer distribution.** Reviewed baseline commit `48e61855a70b4d21a60d89c69ff9a4a9d4dbe6af`. The R&D build passed with Node 24.22.3 on Linux x64. It served the login page against synthetic SQLite. Two offline runs verified the local SMTP submission function. Customer sign-in, end-to-end custody and recovery require additional evidence. Microsoft integration is outside scope.

| Priority and owner | Finding and impact | Acceptance evidence |
|---|---|---|
| First — lifecycle, backend_data_engineer, qa_regression | At `src/lib/assets/asset-management.ts:3403` the return handler defaults to Available and validates condition and status separately. At line 3439 it persists both. Bulk allocation preview at `src/lib/assets/bulk-allocations.ts:109` checks availability. An unusable return can be represented as available. Confirmed in source, not yet reproduced at runtime. | Assign two invented assets. Return one as unusable. Verify that individual and bulk assignment cannot reissue it, the other asset remains assigned and the audit history survives refresh. Also verify that a serviceable return can be assigned again. Record actual results before changing code. |
| Before a customer pilot — installation_upgrade and software_supply_chain | The test archive uses a synthetic location record and omits the logo and import templates. A passing build cannot establish that the advertised import workflow works on a customer device. | Define supported devices and location coverage. Reconcile distributable inputs, third-party notices and locked dependencies to a package manifest. From a clean supported device, download each advertised template, import invented rows, restart and verify persistence. |
| Before a customer pilot — security_privacy and qa_regression | A login page loaded. Customer administrator login, ordinary-user permissions, revocation and company boundaries still lack observed end-to-end results. | Use two invented companies and named roles. Check allowed and denied reads, writes, reports and exports using supported application entry points. Verify revocation takes effect and denied actions leave data unchanged. |
| Before customer deployment — recovery and installation_upgrade | Upgrade, rollback and restore timings are unverified. | Agree on recovery time and acceptable data loss. Upgrade a synthetic prior version, restore to a fresh target, and reconcile custody, audit events and pending work. Record elapsed time and revision pair. |
| Before committing to customer scale — customer_acceptance and database_scale | Capacity and response-time commitments are unspecified. | Agree on inventory size, concurrent technicians and target latency. Measure search and reports under that load and verify concurrent assignment produces one active custodian. |
| Before operational handoff — accessibility_review, monitoring and customer_support | Operator instructions, accessible completion and incident response lack customer-shaped acceptance evidence. | A second operator follows the install and restore guides. A keyboard and screen-reader user can assign and return a device. A simulated worker failure produces a useful redacted alert with an owner and recovery steps. |

For each named step, keep reproduction, code changes and independent verification separate. Only rnd_engineer changes approved R&D application files. The release reviewer records which checks passed for the candidate, which remain open, who owns them and whether rollback was demonstrated. Customer scope and performance targets require agreement before claiming support.
