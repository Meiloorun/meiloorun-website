ALTER TABLE "site_settings" ADD COLUMN "music_provider" text DEFAULT 'listenbrainz' NOT NULL;--> statement-breakpoint
ALTER TABLE "site_settings" ADD CONSTRAINT "site_settings_music_provider" CHECK ("site_settings"."music_provider" in ('listenbrainz', 'lastfm'));
