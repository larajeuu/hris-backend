-- Hari libur nasional (dipakai menghitung hari kerja cuti)
CREATE TABLE holidays (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  holiday_date DATE NOT NULL UNIQUE,
  name         VARCHAR(150) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Satu tabel untuk semua jenis pengajuan; field khusus ada di details
CREATE TABLE requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id     UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  type            VARCHAR(40) NOT NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  start_date      DATE,
  end_date        DATE,
  reason          TEXT,
  details         JSONB NOT NULL DEFAULT '{}',
  working_days    INTEGER,
  current_step    INTEGER NOT NULL DEFAULT 1,
  idempotency_key VARCHAR(100),
  decided_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_request_dates CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

CREATE INDEX idx_requests_employee ON requests (employee_id, created_at DESC);
CREATE INDEX idx_requests_status ON requests (status);
-- kunci idempotensi: satu kunci hanya sekali per karyawan
CREATE UNIQUE INDEX uq_requests_idempotency
  ON requests (employee_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Tahap persetujuan, dibekukan saat pengajuan dibuat
CREATE TABLE request_steps (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  UUID NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  step        INTEGER NOT NULL,
  step_type   VARCHAR(20) NOT NULL CHECK (step_type IN ('supervisor', 'hr')),
  approver_id UUID REFERENCES employees(id) ON DELETE SET NULL, -- kosong untuk tahap hr
  status      VARCHAR(20) NOT NULL DEFAULT 'waiting'
              CHECK (status IN ('waiting', 'pending', 'approved', 'rejected', 'skipped')),
  decided_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at  TIMESTAMPTZ,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_request_step UNIQUE (request_id, step)
);

CREATE INDEX idx_request_steps_approver ON request_steps (approver_id, status);