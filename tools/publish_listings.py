#!/usr/bin/env python3
"""BFP public website — publish job (Piece 5).

Maven-run at publish time. One home for the facts (Ezzie): this job never
writes facts. It does three things:

  1. PUBLICATION CONFIRMATION — for every Ezzie listing Jen/Samantha have
     approved and moved to `publish_pending`, it enables serving (the
     owner-gated activation flag no SQL function owns — coverage_read calls
     it "owner_gated_not_in_this_pair") and records the serving read-back
     (`listing_record_serving_readback`, observed='live'), which is the act
     that flips publish_pending -> published in Ezzie's state machine
     (PL-06: Published is a verified serving outcome, never a bare
     transition).
  2. MANIFEST — it enumerates the listings now in a published-family state
     with serving on, and writes src/_data/listingsManifest.json holding
     IDENTITY ONLY: listing_id + slug + address label. Never facts.
  3. SERVING READ-BACK — every manifest candidate is verified through the
     anonymous public route (PostgREST + Ezzie's publishable key, the same
     call the site's browser code makes). A candidate whose public read
     does not return the published projection is REPORTED, excluded from
     the manifest, and flagged in Ezzie via a 'discrepancy' read-back —
     never silently dropped.
  4. MEDIA SYNC (GATE-QUEUE 469) — the site serves photo files from
     src/assets/media/<rendition_ref>; Ezzie-held photos (line 440) live
     only in Ezzie's listing-photos bucket, so their files never arrive by
     themselves. For every serving rendition of every VERIFIED listing
     whose file is absent under src/assets/media/, the bytes are fetched
     from the bucket (the rendition row's storage_path) and written under
     exactly that rendition_ref, verified against the row's size/sha256
     before writing. A serving rendition that cannot be fetched is a
     named FAILURE (non-zero exit), never silently skipped. Files under
     src/assets/media/ whose photos no longer serve are REPORTED as
     removed — never deleted by this job.

     Fetch channel: the same publishable key the public read uses, against
     the Storage API. The bucket is private; Ezzie's storage policy
     "Listing photos: public can view serving renditions" (backed by
     public.listing_photo_public_scope) scopes what that key may read to
     currently-serving renditions — the same set the public site shows
     anonymous visitors. The policy is an Ezzie-side prerequisite, applied
     once from tools/media-sync-storage-policy.sql; without it every
     fetch is refused and reported as a named failure.

Listings that were in the previous manifest but no longer publish are
reported as removed; the rebuilt site simply stops linking them.

Usage:
    python3 tools/publish_listings.py [--dry-run]

Exit code is non-zero when any candidate failed verification, so the gate
notices instead of shipping a partial set unexamined.
"""

import hashlib
import json
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ORG_ID = "584a72ed-0b99-482e-8a5a-1ce81d5d68e6"
# Jen's Ezzie user — the approver/operator of record for the SQL write
# family, exactly as the Piece 3 seed ran (SET request.jwt.claims).
OPERATOR_SUB = "2bda1a1a-f693-45d9-8584-0fa5b63f29da"
JWT_HEADER = (
    "SET request.jwt.claims = "
    f"'{{\"sub\":\"{OPERATOR_SUB}\",\"role\":\"authenticated\"}}'; "
)
SUPABASE_URL = "https://hpuugxbrvdxdpnyeueyv.supabase.co"
# Publishable client key — public by design; listing_public_read itself
# is the lock (it serves only the approved published projection).
PUBLISHABLE_KEY = "sb_publishable_OX7MU_Y_byuwkAVppdfNBQ_hWsa-nmm"
SB_API = Path.home() / "workspace/custom-connectors/custom.supabase/bin/sb_api.py"
REPO_ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = REPO_ROOT / "src/_data/listingsManifest.json"
MEDIA_DIR = REPO_ROOT / "src/assets/media"
STORAGE_BUCKET = "listing-photos"
READBACK_SOURCE = "bfp-website publish job"
PUBLISHED_FAMILY = ("published", "paused", "under_application", "lease_pending")
STREET_SUFFIXES = {
    "drive", "dr", "street", "st", "avenue", "ave", "lane", "ln",
    "court", "ct", "road", "rd", "boulevard", "blvd", "circle", "cir",
    "place", "pl",
}


def sql(query: str):
    """Run one SQL statement through the Supabase helper; return parsed rows."""
    proc = subprocess.run(
        [sys.executable, str(SB_API), "query", "--sql", query],
        capture_output=True, text=True, timeout=120,
    )
    out = proc.stdout
    marker = out.find(":: ")
    if proc.returncode != 0 or marker < 0:
        raise RuntimeError(f"sb_api failed: {out.strip()} {proc.stderr.strip()}")
    return json.loads(out[marker + 3:])


def call_fn(fn: str, payload: dict):
    body = json.dumps(payload).replace("'", "''")
    rows = sql(f"{JWT_HEADER}SELECT public.{fn}('{body}'::jsonb) AS r")
    return rows[0]["r"]


def anon_public_read(listing_id: str) -> dict:
    req = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/rpc/listing_public_read",
        data=json.dumps({"p_input": {"listing_id": listing_id}}).encode(),
        headers={
            "apikey": PUBLISHABLE_KEY,
            "Authorization": f"Bearer {PUBLISHABLE_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode())


def serving_rendition_rows(listing_id: str):
    """Rendition rows for one listing's published version, under exactly
    the filter listing_public_read serves. The public projection exposes
    rendition_ref only; this direct read is the smallest one that also
    carries storage_path / size / sha256, and it rides the same sb_api
    channel as every other read in this job. Paged: the sb_api helper
    prints at most 4000 chars of a result, and one listing's rows can
    exceed that — a page of 8 stays safely under it."""
    rows = []
    offset = 0
    while True:
        page = sql(
            "SELECT m.rendition_ref, m.storage_path, m.size_bytes, "
            "m.content_sha256 "
            "FROM public.listing_media_renditions m "
            "JOIN public.listings l ON l.id = m.listing_id "
            f"WHERE m.listing_id = '{listing_id}' "
            "AND m.version_id = l.published_version_id "
            "AND m.approved_for_public AND m.rights_status = 'approved' "
            "AND m.inspection_status IN ('clean','redacted') "
            "AND m.rendition_ref IS NOT NULL "
            "ORDER BY m.sort_order, m.created_at, m.id "
            f"LIMIT 8 OFFSET {offset}"
        )
        rows.extend(page)
        if len(page) < 8:
            return rows
        offset += 8


def fetch_storage_object(storage_path: str) -> bytes:
    """Bytes of one object in the listing-photos bucket, read with the
    publishable key — the same credential the anonymous public read uses.
    Ezzie's serving-renditions storage policy scopes what the key may
    read; anything outside that set is refused by the storage server."""
    url = (f"{SUPABASE_URL}/storage/v1/object/{STORAGE_BUCKET}/"
           + urllib.parse.quote(storage_path, safe="/"))
    req = urllib.request.Request(
        url,
        headers={
            "apikey": PUBLISHABLE_KEY,
            "Authorization": f"Bearer {PUBLISHABLE_KEY}",
        },
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read()


def sync_media(verified, verified_media, dry_run, failures):
    """Step 4 — MEDIA SYNC. `verified` is [(listing_id, address_label)]
    for every listing whose public read returned ok — including one the
    manifest step later excludes (e.g. a slug collision): its photos
    still serve through the projection, so they are not "no longer
    serving". `verified_media` maps listing_id -> the rendition_refs its
    verified public projection serves (the authority for what serves);
    the rendition rows supply the Ezzie bytes' address. Returns nothing;
    appends named failures to `failures`."""
    serving_refs = set()
    present = fetched = would_fetch = 0
    for lid, label in verified:
        rows = {r["rendition_ref"]: r for r in serving_rendition_rows(lid)}
        for ref in verified_media.get(lid, []):
            serving_refs.add(ref)
            row = rows.get(ref)
            if row is None:
                failures.append(
                    f"{lid} ({label}): public projection serves {ref} but "
                    "no rendition row carries it — cannot be fetched")
                continue
            dest = MEDIA_DIR / ref
            if Path(ref).is_absolute() or ".." in Path(ref).parts:
                failures.append(
                    f"{lid} ({label}): rendition_ref {ref!r} escapes "
                    "src/assets/media — refused")
                continue
            if dest.exists():
                present += 1
                continue
            if not row["storage_path"]:
                failures.append(
                    f"{lid} ({label}): serving rendition {ref} is missing "
                    "from src/assets/media and carries no Ezzie bytes "
                    "(storage_path is null) — cannot be fetched")
                continue
            if dry_run:
                would_fetch += 1
                print(f"[dry-run] would fetch: {ref} <- "
                      f"{STORAGE_BUCKET}/{row['storage_path']} ({label})")
                continue
            try:
                data = fetch_storage_object(row["storage_path"])
            except Exception as exc:  # HTTP refusal, timeout, DNS — named
                failures.append(
                    f"{lid} ({label}): could not fetch serving rendition "
                    f"{ref} from {STORAGE_BUCKET}/{row['storage_path']}: "
                    f"{exc}")
                continue
            if row["size_bytes"] is not None and len(data) != row["size_bytes"]:
                failures.append(
                    f"{lid} ({label}): fetched {ref} is {len(data)} bytes, "
                    f"the rendition row says {row['size_bytes']} — not written")
                continue
            if row["content_sha256"]:
                digest = hashlib.sha256(data).hexdigest()
                if digest != row["content_sha256"]:
                    failures.append(
                        f"{lid} ({label}): fetched {ref} sha256 {digest} "
                        f"does not match the rendition row's "
                        f"{row['content_sha256']} — not written")
                    continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            fetched += 1
            print(f"media synced: {ref} <- "
                  f"{STORAGE_BUCKET}/{row['storage_path']} ({label})")

    # Files whose photos no longer serve: reported, never deleted.
    if MEDIA_DIR.exists():
        for f in sorted(MEDIA_DIR.rglob("*")):
            if f.is_file():
                rel = f.relative_to(MEDIA_DIR).as_posix()
                if rel not in serving_refs:
                    print("no longer serving (reported only, file left in "
                          f"place): src/assets/media/{rel}")
    if dry_run:
        print(f"media sync [dry-run]: {present} present, "
              f"{would_fetch} would fetch")
    else:
        print(f"media sync: {present} present, {fetched} fetched")


def slugify_address(address_line_1: str) -> str:
    tokens = re.sub(r"[^a-z0-9 ]", " ", address_line_1.lower()).split()
    if tokens and tokens[-1] in STREET_SUFFIXES and len(tokens) > 1:
        tokens = tokens[:-1]
    return "-".join(tokens)


def main() -> int:
    dry_run = "--dry-run" in sys.argv
    failures = []

    prev_ids = set()
    if MANIFEST_PATH.exists():
        prev = json.loads(MANIFEST_PATH.read_text())
        prev_ids = {e["listing_id"] for e in prev.get("listings", [])}

    family = ",".join(f"'{s}'" for s in PUBLISHED_FAMILY)
    candidates = sql(
        "SELECT l.id, l.publication_state, l.serving_enabled, "
        "l.approved_version_id, l.published_version_id, "
        "p.display_name, p.address_line_1, p.city, p.state "
        "FROM public.listings l JOIN public.properties p ON p.id = l.property_id "
        f"WHERE l.org_id = '{ORG_ID}' "
        f"AND l.publication_state IN ('publish_pending',{family}) "
        "ORDER BY p.address_line_1"
    )

    # 1. Confirm publication for anything standing at publish_pending.
    for row in candidates:
        if row["publication_state"] != "publish_pending":
            continue
        lid = row["id"]
        if not row["approved_version_id"]:
            failures.append(f"{lid}: publish_pending with no approved version — skipped")
            continue
        if not dry_run:
            if not row["serving_enabled"]:
                sql(f"UPDATE public.listings SET serving_enabled = true, "
                    f"updated_at = now() WHERE id = '{lid}'")
            res = call_fn("listing_record_serving_readback", {
                "org_id": ORG_ID, "listing_id": lid,
                "version_id": row["approved_version_id"],
                "observed": "live", "source": READBACK_SOURCE,
            })
            if res.get("result") != "published":
                failures.append(f"{lid}: read-back did not publish: {res}")
        print(f"publish_pending -> confirmed: {row['address_line_1']} ({lid})")

    # 2. Enumerate the published set as it now stands.
    published = sql(
        "SELECT l.id, l.publication_state, p.display_name, p.address_line_1, "
        "p.city, p.state "
        "FROM public.listings l JOIN public.properties p ON p.id = l.property_id "
        f"WHERE l.org_id = '{ORG_ID}' AND l.serving_enabled "
        f"AND l.publication_state IN ({family}) "
        "AND l.published_version_id IS NOT NULL ORDER BY p.address_line_1"
    )

    # 3. Verify each candidate through the anonymous public read.
    entries = []
    verified = []
    verified_media = {}
    seen_slugs = {}
    for row in published:
        lid = row["id"]
        read = anon_public_read(lid)
        if read.get("outcome") != "ok":
            failures.append(
                f"{lid} ({row['address_line_1']}): public read returned "
                f"{read.get('outcome')!r} — excluded from manifest")
            if not dry_run:
                call_fn("listing_record_serving_readback", {
                    "org_id": ORG_ID, "listing_id": lid,
                    "observed": "discrepancy", "source": READBACK_SOURCE,
                })
            continue
        verified_media[lid] = [
            m["rendition_ref"] for m in read.get("media", [])
            if m.get("rendition_ref")
        ]
        verified.append((
            lid,
            f"{row['display_name']}, {row['city']}, {row['state']}",
        ))
        slug = slugify_address(row["address_line_1"])
        if slug in seen_slugs:
            failures.append(f"{lid}: slug {slug!r} collides with {seen_slugs[slug]}")
            continue
        seen_slugs[slug] = lid
        entries.append({
            "listing_id": lid,
            "slug": slug,
            "address_label": f"{row['display_name']}, {row['city']}, {row['state']}",
        })
        print(f"verified serving: {row['address_line_1']} -> /homes/{slug}/ "
              f"(state {row['publication_state']})")

    # 4. Media sync — fetch Ezzie-held photo files the site is missing.
    sync_media(verified, verified_media, dry_run, failures)

    new_ids = {e["listing_id"] for e in entries}
    for removed_id in sorted(prev_ids - new_ids):
        print(f"removed from manifest (no longer publishing): {removed_id}")

    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "listings": entries,
    }
    if dry_run:
        print("[dry-run] manifest not written:")
        print(json.dumps(manifest, indent=2))
    else:
        MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n")
        print(f"manifest written: {MANIFEST_PATH} ({len(entries)} listing(s))")

    if failures:
        print("\nFAILURES — candidates that did not serve (reported, not dropped silently):")
        for f in failures:
            print(f"  - {f}")
        return 1
    print("publish run clean.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
