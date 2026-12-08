-- Nearby origin at H3 resolution 10.
--
-- The user's picked point (search result or GPS) is stored as a res-10 cell
-- instead of raw coordinates. Nearby distances use that cell's centroid, which
-- is within ~35-70 m of the picked point. Rows without it (legacy users) keep
-- using the locality res-8 centroid, so no backfill is needed.

alter table public.profile_locations
  add column origin_h3_r10 text;

alter table public.profile_locations
  add constraint profile_locations_origin_h3_r10_check
  check (
    origin_h3_r10 is null
    or (
      char_length(origin_h3_r10) = 15
      and origin_h3_r10 ~ '^8a[0-9a-f]{13}$'
    )
  );

comment on column public.profile_locations.origin_h3_r10 is
  'H3 res-10 cell centroid used as the nearby distance origin. Null falls back to the locality res-8 centroid.';

-- Rollback:
-- alter table public.profile_locations drop constraint if exists profile_locations_origin_h3_r10_check;
-- alter table public.profile_locations drop column if exists origin_h3_r10;
