import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { siteSettings } from '../../db/schema.ts';

export type MusicSettings = Pick<typeof siteSettings.$inferSelect, 'musicProvider'>;

export async function readMusicSettings(db: NodePgDatabase): Promise<MusicSettings> {
  const [row] = await db.select({
    musicProvider: siteSettings.musicProvider,
  }).from(siteSettings).where(eq(siteSettings.id, 'main'));
  return row ?? { musicProvider: 'listenbrainz' };
}

export async function saveMusicSettings(db: NodePgDatabase, settings: MusicSettings) {
  const { musicProvider } = settings;
  await db.insert(siteSettings).values({ id: 'main', musicProvider }).onConflictDoUpdate({
    target: siteSettings.id, set: { musicProvider, updatedAt: new Date() },
  });
}
