-- Data karyawan tambahan
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS address           TEXT,
  ADD COLUMN IF NOT EXISTS bank_account      VARCHAR(100),
  ADD COLUMN IF NOT EXISTS emergency_contact VARCHAR(200);

-- Warna shift untuk tampilan aplikasi
ALTER TABLE shifts ADD COLUMN IF NOT EXISTS color VARCHAR(9);

-- Dokumen karyawan (slip gaji & kontrak) yang diunggah HR
CREATE TABLE IF NOT EXISTS employee_documents (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind        VARCHAR(10) NOT NULL CHECK (kind IN ('slip', 'kontrak')),
  period      CHAR(7),
  label       VARCHAR(200) NOT NULL,
  file_id     UUID NOT NULL REFERENCES files(id),
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_employee_documents_employee
  ON employee_documents (employee_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_slip_period
  ON employee_documents (employee_id, period) WHERE kind = 'slip';

-- Lampiran pengajuan (surat dokter, bukti klaim, dst.)
CREATE TABLE IF NOT EXISTS request_attachments (
  request_id UUID NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  file_id    UUID NOT NULL REFERENCES files(id),
  PRIMARY KEY (request_id, file_id)
);

-- Pengaturan perusahaan (tabel settings sudah ada dari migrasi 004)
INSERT INTO settings (key, value) VALUES
  ('company',         '{"name": "HRIS"}'),
  ('weekly_schedule', '[null,null,null,null,null,null,null]'),
  ('overtime',        '{"min_minutes": 30}'),
  ('leave',           '{"annual_quota": 12}'),
  ('hr_contact',      '{"email": "", "phone": "", "hours": ""}'),
  ('policies',        '[]')
ON CONFLICT (key) DO NOTHING;