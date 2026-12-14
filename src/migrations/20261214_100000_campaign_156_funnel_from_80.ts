import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

// One-off: campaign 156 ("நம்ம சாமி நம்ம கோவில் ஒன்றிய நிகழ்ச்சி") was filtered from
// session #116 (பெரம்பலூர் only). Switch it — and all its district sessions — to the
// whole NSNK campaign (#80), so every district lists its own NSNK attendees.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   UPDATE "events" SET "funnel_parent_id" = 80, "updated_at" = now()
   WHERE ("id" = 156 OR "parent_event_id" = 156)
     AND EXISTS (SELECT 1 FROM "events" WHERE "id" = 80 AND "kind" = 'campaign_parent');`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   UPDATE "events" SET "funnel_parent_id" = 116, "updated_at" = now()
   WHERE "id" = 156 OR "parent_event_id" = 156;`)
}
