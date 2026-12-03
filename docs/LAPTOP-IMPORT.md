# Laptop register import

Upload the converted **Assets** sheet using **Bulk Import → Laptop**. The original
legacy register headings are not supported by the standard uploader.

The laptop template permits `Retired` for historical retired laptops.
This requires asset-record and allocation permissions. In the app, use the
manual Decommission action to record a date, reason and final outcome. Invoice and
warranty fields also require financial permission so they are not silently lost.
The converter records the original source in Notes and warns that retirement dates and
disposal outcomes are unknown; no disposal event or date is fabricated.

The supplied register contains 840 unique serials: 243 retired (`Retired`),
580 pending assignment (`Reserved`), 10 stock (`Instock`) and 7 missing (`Lost`).
Original users, adapter serials, issue dates, remarks, status and purchase values
are preserved in Notes. Purchase prices remain blank pending currency confirmation.

Review 770 missing asset owners individually. Register approved owners, brands,
models and locations in Administration before upload. The converted workbook's
Review sheet identifies source rows needing attention; correct the corresponding
Assets row. Do not infer ownership or create allocations from user names alone.

The preview is a dry run. Any error prevents the complete batch from committing.
Existing serials and barcodes are rejected instead of overwriting assets. After
reviewing data, deploy the tested application update, preview with an authorised
production import account, and confirm only after every error is resolved.

Run `node scripts/laptop-import-smoke.mjs` for the conversion and API checks. An
optional workbook path also verifies the Excel round trip and full batch preview.
