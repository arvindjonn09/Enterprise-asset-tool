export function GET() {
  const fingerprint = process.env.ASSETHALO_ANDROID_CERT_SHA256?.trim().toUpperCase() || "";
  const valid = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fingerprint);
  return Response.json(valid && process.env.ANDROID_PACKAGE_NAME?.trim() ? [{
    relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
    target: { namespace: "android_app", package_name: process.env.ANDROID_PACKAGE_NAME?.trim() || "", sha256_cert_fingerprints: [fingerprint] },
  }] : [], { headers: { "cache-control": "public, max-age=3600" } });
}
