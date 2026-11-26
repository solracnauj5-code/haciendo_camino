CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name varchar(120) NOT NULL,
  username varchar(32) NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role varchar(20) NOT NULL CHECK (role IN ('ADMIN', 'ADMINISTRATIVA', 'CHOFER')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS trips (
  id bigserial PRIMARY KEY,
  trip_date date NOT NULL,
  driver_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  client varchar(160) NOT NULL,
  origin varchar(250) NOT NULL,
  destination varchar(250) NOT NULL,
  remito varchar(80) NOT NULL DEFAULT '',
  notes varchar(2000) NOT NULL DEFAULT '',
  status varchar(32) NOT NULL CHECK (
    status IN ('BORRADOR', 'PENDIENTE_FACTURACION', 'FACTURADO', 'CERRADO', 'REABIERTO')
  ),
  invoice_amount numeric(12, 2),
  invoice_date date,
  admin_notes varchar(2000) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  modified_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  modified_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  CHECK (invoice_amount IS NULL OR invoice_amount > 0)
);

CREATE INDEX IF NOT EXISTS trips_driver_date_idx ON trips (driver_id, trip_date DESC);
CREATE INDEX IF NOT EXISTS trips_status_date_idx ON trips (status, trip_date DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_name varchar(120) NOT NULL,
  action varchar(64) NOT NULL,
  entity_type varchar(24) NOT NULL,
  record_id varchar(64) NOT NULL,
  previous_value jsonb,
  new_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_log_created_at_idx ON audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_entity_idx ON audit_log (entity_type, record_id);
