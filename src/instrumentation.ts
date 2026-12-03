export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { migrateAssetManagementSchema } = await import(
      "@/lib/assets/asset-management"
    );
    migrateAssetManagementSchema();
    const { migrateHelpResources } = await import('@/core/database/migrations/help-resources');
    const { getDb } = await import('@/lib/database/assets-db');
    migrateHelpResources(getDb());
    const { migrateKnowledgeBase } = await import('@/core/database/migrations/knowledge-base');
    migrateKnowledgeBase(getDb());
    const { migrateMicrosoftIntegrationSchema } = await import('@/lib/microsoft/microsoft-integration');
    migrateMicrosoftIntegrationSchema();
    if (process.env.NODE_ENV === 'production' && process.env.npm_lifecycle_event !== 'build') {
      const { ensureBootstrapAdmin } = await import('@/lib/auth/auth-store');
      ensureBootstrapAdmin();
    }
  }
}
