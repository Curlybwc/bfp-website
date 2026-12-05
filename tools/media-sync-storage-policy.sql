-- GATE-QUEUE 469 — Ezzie-side prerequisite for the website media-sync leg.
--
-- NOT run by tools/publish_listings.py. The gate applies this ONCE to the
-- Ezzie database (project hpuugxbrvdxdpnyeueyv) at landing; until then the
-- sync's fetches are refused by the storage server and reported by the
-- tool as named failures (non-zero exit) — nothing is silently skipped.
--
-- Why: the listing-photos bucket is private, and its only SELECT policy
-- ("Listing photos: org members can view") serves the authenticated role.
-- The website publish job's only storage-visible credential is Ezzie's
-- publishable key (anon role) — the same key the site's anonymous visitors
-- effectively stand behind. This policy lets that key read exactly the
-- objects that are already public in effect: renditions currently serving
-- on the public website (published version of a serving listing,
-- approved_for_public, rights approved, inspection clean/redacted) — the
-- same filter listing_public_read serves. Nothing pre-publication, nothing
-- unapproved, nothing from a non-serving listing becomes readable.
--
-- Shape follows the house pattern (cf. hw_photo_scope +
-- household_chore_photos_select): a STABLE SECURITY DEFINER scope function
-- named from the storage policy's USING clause.

CREATE OR REPLACE FUNCTION public.listing_photo_public_scope(p_path text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT p_path IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.listing_media_renditions m
    JOIN public.listings l ON l.id = m.listing_id
    WHERE m.storage_path = p_path
      AND l.serving_enabled
      AND l.publication_state IN
        ('published','paused','under_application','lease_pending')
      AND l.published_version_id IS NOT NULL
      AND m.version_id = l.published_version_id
      AND m.approved_for_public
      AND m.rights_status = 'approved'
      AND m.inspection_status IN ('clean','redacted')
      AND m.rendition_ref IS NOT NULL
  );
$$;

DROP POLICY IF EXISTS "Listing photos: public can view serving renditions"
  ON storage.objects;

CREATE POLICY "Listing photos: public can view serving renditions"
  ON storage.objects
  FOR SELECT
  TO anon
  USING (
    bucket_id = 'listing-photos'
    AND public.listing_photo_public_scope(name)
  );
