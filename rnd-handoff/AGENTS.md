# Enterprise Asset Tool R&D

Start in C:\R_and_D_steps\v1. Read [the orchestrator](<R&D.agent orchestrator.md>) before assigning work. These instructions apply to every role and child process. The parent is responsible for enforcing them even if a delegated agent lacks workspace context.

## Current scope

For a new application revision or testing on a second device, also read [the update handoff](CLAUDE.md).

All application areas are eligible for R&D improvements except SMTP and Microsoft integrations. Work one requested step at a time. Planning and review roles are read-only. Only rnd_engineer may implement an approved R&D change. Keep the agent pack separate from application source.

Leave SMTP and Microsoft integration implementations unchanged. Exclude Microsoft integration tests. For an in-scope workflow that depends on Microsoft, substitute an inert local stub at the application boundary. SMTP is eligible only for a fake smoke test. In a verified offline runner, trigger the application's notification path with invented data and route it exclusively to a loopback-only fake SMTP server with forwarding disabled. Assert that it captures exactly one expected message with the intended synthetic envelope recipients and subject. If isolation or exclusive routing cannot be verified, skip the smoke test and record why. A pass verifies local submission only.

## Data boundary

R&D and production are independent. Keep their files, databases, configuration, credentials, services and test results separate. A bug report, screenshot, issue, commit SHA, passing test or request to fix an R&D bug grants no production access. The user requires a separate approval code before any production handoff. Its verification procedure is currently undefined. Keep the handoff on HOLD until the user defines that procedure and the code is verified through it. Never request or store a secret code in chat, issues or this pack. Production changes still require the separate human promotion process and must never run from this pack.

- Never access the existing application tree at C:\assests, its databases, backups, exports, logs, attachments, credentials or connected services. Never use real data in any form, including anonymised, sampled, transformed or copied data. Do not infer fixtures from it.
- Use only newly invented synthetic fixtures in a verified disposable test environment. Never use existing database files, snapshots, volumes, live endpoints, real mail, Teams, Microsoft Graph or production credentials. Do not read .env files or secret values. Do not follow links or junctions out of R&D.
- Before execution, require a technically isolated runner with no access to production storage, clean allowlisted environment, no inherited secrets, no host sockets or shared volumes, blocked outbound traffic and local mocks. Verify absolute paths and child process defaults. A folder or agent instruction alone cannot enforce isolation. If uncertain, stop execution and report HOLD.
- Only future approved source intake may contact https://github.com/arvindjonn09/Enterprise-asset-tool for read-only source review. Inspect the path manifest first and select reviewed source files at a pinned revision. Exclude history, data files, dumps, archives, secrets, logs, uploads, dependencies and generated artifacts. Do not clone blindly, execute hooks or follow submodules. If source safety cannot be established, request a clean source-only package.
- Never push, merge, publish, dispatch CI, change GitHub settings or deploy from this pack. Production promotion is a separate human decision and separately authorised process. Never transfer test data to production.
- Keep evidence free of secrets and personal information. Never claim a test passed without observed results. Report commands, target isolation, skipped checks, risks and rollback. Do not remove anything except explicitly verified disposable resources created by the same run.
