import type { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'

// One-off: create the strict funnel campaign "நம்ம சாமி நம்ம கோவில் ஒன்றிய நிகழ்ச்சி"
// (29 Nov – 30 Dec 2026 IST), pool = people present in session #116.
// Created through the Local API so the Events afterChange hook fans it out to
// one session per district. Idempotent: skips if the campaign already exists.
const NAME = 'நம்ம சாமி நம்ம கோவில் ஒன்றிய நிகழ்ச்சி'
const SOURCE_SESSION = 116

export async function up({ payload, req }: MigrateUpArgs): Promise<void> {
  const existing = await payload.count({
    collection: 'events', overrideAccess: true, req,
    where: { and: [{ name: { equals: NAME } }, { kind: { equals: 'campaign_parent' } }] },
  })
  if (existing.totalDocs) { payload.logger.info(`campaign "${NAME}" already exists; skipping`); return }

  const src = await payload.findByID({ collection: 'events', id: SOURCE_SESSION, overrideAccess: true, depth: 0, req }).catch(() => null)
  if (!src || (src as { kind?: string }).kind === 'campaign_parent') {
    payload.logger.error(`source session #${SOURCE_SESSION} missing or not a session; campaign not created`)
    return
  }

  const root = await payload.find({
    collection: 'geoNodes', overrideAccess: true, depth: 0, limit: 1, sort: 'id', req,
    where: { level: { equals: 'state' } },
  })
  const scopeId = root.docs[0]?.id as number | undefined
  if (!scopeId) { payload.logger.error('no state geoNode; campaign not created'); return }

  const startAt = new Date('2026-11-29T00:00:00+05:30').toISOString()
  const endAt = new Date('2026-12-30T23:59:00+05:30').toISOString()
  const ev = await payload.create({
    collection: 'events', overrideAccess: true, req,
    data: {
      name: NAME, kind: 'campaign_parent', geoNode: scopeId,
      takerLevel: 'district', startAt, endAt, date: startAt,
      funnelParent: SOURCE_SESSION,
    } as unknown as { name: string; kind: 'campaign_parent' },
  })
  const sessions = await payload.count({
    collection: 'events', overrideAccess: true, req,
    where: { parentEvent: { equals: ev.id } },
  })
  payload.logger.info(`created campaign #${ev.id} "${NAME}" (strict from #${SOURCE_SESSION}) with ${sessions.totalDocs} district sessions`)
}

export async function down(_args: MigrateDownArgs): Promise<void> {}
