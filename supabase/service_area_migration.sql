-- Service area support: each PIN keeps its localities (with OpenStreetMap
-- outlines or points) and the merged 3 km service area as GeoJSON.
alter table public.serviceable_pincodes
  add column if not exists localities jsonb not null default '[]'::jsonb,
  add column if not exists service_area jsonb;
