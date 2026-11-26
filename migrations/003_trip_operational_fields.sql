ALTER TABLE trips
  ADD COLUMN IF NOT EXISTS dispatch_number varchar(100) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS package_count integer,
  ADD COLUMN IF NOT EXISTS weight_kg numeric(12, 2),
  ADD COLUMN IF NOT EXISTS empty_return boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS remito_photo_data text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS customs_exit_photo_data text NOT NULL DEFAULT '';

ALTER TABLE trips
  ADD CONSTRAINT trips_package_count_positive
    CHECK (package_count IS NULL OR package_count > 0),
  ADD CONSTRAINT trips_weight_kg_positive
    CHECK (weight_kg IS NULL OR weight_kg > 0);
