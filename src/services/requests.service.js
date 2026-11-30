
const pool = require('../config/db');
const REQUEST_TYPES = require('../config/requestTypes');
const HttpError = require('../utils/httpError');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateDate(value, fieldName) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, 'VALIDATION_ERROR', `${fieldName} harus menggunakan format YYYY-MM-DD`, {
      [fieldName]: 'Format tanggal tidak valid',
    });
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new HttpError(400, 'VALIDATION_ERROR', `${fieldName} tidak valid`, {
      [fieldName]: 'Tanggal tidak valid',
    });
  }
}

function validateTime(value, fieldName) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new HttpError(400, 'VALIDATION_ERROR', `${fieldName} harus menggunakan format HH:mm`, {
      [fieldName]: 'Format waktu tidak valid',
    });
  }
}

function validateRequestPayload(type, body) {
  const { start_date, end_date, details = {} } = body;

  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'details harus berupa object');
  }

  if (type.date_mode === 'range') {
    if (!start_date || !end_date) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'start_date dan end_date wajib diisi');
    }

    validateDate(start_date, 'start_date');
    validateDate(end_date, 'end_date');

    if (end_date < start_date) {
      throw new HttpError(400, 'INVALID_DATE_RANGE', 'Tanggal akhir tidak boleh sebelum tanggal mulai');
    }
  }

  if (type.date_mode === 'date' || type.date_mode === 'time') {
    if (!start_date) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'start_date wajib diisi');
    }

    validateDate(start_date, 'start_date');
  }

  const requiredFields = {
    half_day: ['start_time', 'end_time'],
    late_arrival: ['start_time', 'end_time'],
    early_leave: ['start_time', 'end_time'],
    out_of_office: ['start_time', 'end_time'],
    overtime: ['start_time', 'end_time'],
    business_trip: ['destination'],
    shift_swap: ['partner_employee_id'],
    shift_change: ['target_shift'],
    attendance_correction: ['attendance_id'],
    reimbursement: ['category', 'amount'],
    employment_letter: ['purpose'],
    personal_data_change: ['field', 'new_value'],
  };

  for (const field of requiredFields[type.code] || []) {
    if (
      details[field] === undefined ||
      details[field] === null ||
      details[field] === ''
    ) {
      throw new HttpError(400, 'VALIDATION_ERROR', `details.${field} wajib diisi`, {
        [`details.${field}`]: 'Field wajib diisi',
      });
    }
  }

  if (['half_day', 'late_arrival', 'early_leave', 'out_of_office', 'overtime'].includes(type.code)) {
    validateTime(details.start_time, 'details.start_time');
    validateTime(details.end_time, 'details.end_time');

    if (details.end_time <= details.start_time) {
      throw new HttpError(400, 'INVALID_TIME_RANGE', 'Waktu selesai harus setelah waktu mulai');
    }
  }

  if (type.code === 'shift_swap' && !UUID_REGEX.test(details.partner_employee_id)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'partner_employee_id harus berupa UUID');
  }

  if (type.code === 'reimbursement') {
    const categories = ['transport', 'health', 'business_trip', 'other'];

    if (!categories.includes(details.category)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Kategori reimbursement tidak valid');
    }

    if (!Number.isFinite(Number(details.amount)) || Number(details.amount) < 1) {
      throw new HttpError(400, 'INVALID_AMOUNT', 'Jumlah reimbursement minimal 1');
    }
  }

  if (
    type.code === 'personal_data_change' &&
    !['address', 'phone', 'email', 'bank_account', 'emergency_contact'].includes(details.field)
  ) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Field data pribadi tidak valid');
  }
}

async function getEmployee(client, employeeId) {
  const result = await client.query(
    `
      SELECT
        e.id,
        e.supervisor_1_id,
        e.supervisor_2_id,
        s1.name AS supervisor_1_name,
        s2.name AS supervisor_2_name
      FROM employees e
      LEFT JOIN employees s1
        ON s1.id = e.supervisor_1_id
        AND s1.is_active = true
      LEFT JOIN employees s2
        ON s2.id = e.supervisor_2_id
        AND s2.is_active = true
      WHERE e.id = $1
        AND e.is_active = true
    `,
    [employeeId]
  );

  if (!result.rows[0]) {
    throw new HttpError(404, 'EMPLOYEE_NOT_FOUND', 'Data pegawai tidak ditemukan');
  }

  return result.rows[0];
}

function buildApprovalFlow(type, employee) {
  const flow = [];

  if (type.approval.includes('supervisor')) {
    if (employee.supervisor_1_id && employee.supervisor_1_name) {
      flow.push({
        step: flow.length + 1,
        step_type: 'supervisor',
        approver_id: employee.supervisor_1_id,
      });
    }

    if (employee.supervisor_2_id && employee.supervisor_2_name) {
      flow.push({
        step: flow.length + 1,
        step_type: 'supervisor',
        approver_id: employee.supervisor_2_id,
      });
    }
  }

  if (type.approval.includes('hr') || flow.length === 0) {
    flow.push({
      step: flow.length + 1,
      step_type: 'hr',
      approver_id: null,
    });
  }

  return flow;
}

async function getRequestResult(client, requestId) {
  const requestResult = await client.query(
    `
      SELECT
        r.id,
        r.type,
        r.status,
        r.start_date,
        r.end_date,
        r.reason,
        r.working_days,
        r.current_step,
        r.details,
        r.created_at
      FROM requests r
      WHERE r.id = $1
    `,
    [requestId]
  );

  const request = requestResult.rows[0];

  if (!request) return null;

  const stepsResult = await client.query(
    `
      SELECT
        rs.step,
        rs.step_type,
        rs.approver_id,
        e.name AS approver_name,
        rs.status,
        rs.decided_at,
        rs.note
      FROM request_steps rs
      LEFT JOIN employees e ON e.id = rs.approver_id
      WHERE rs.request_id = $1
      ORDER BY rs.step ASC
    `,
    [requestId]
  );

  const type = REQUEST_TYPES.find((item) => item.code === request.type);

  return {
    ...request,
    type_name: type?.name || request.type,
    steps: stepsResult.rows.map((step) => ({
      step: step.step,
      type: step.step_type,
      approver: step.approver_id
        ? { id: step.approver_id, name: step.approver_name }
        : null,
      status: step.status,
      decided_at: step.decided_at,
      note: step.note,
    })),
  };
}

async function createRequest(employeeId, body, idempotencyKey) {
  const type = REQUEST_TYPES.find((item) => item.code === body.type);

  if (!type) {
    throw new HttpError(400, 'INVALID_REQUEST_TYPE', 'Jenis pengajuan tidak valid');
  }

  // Upload belum terhubung ke tabel penyimpanan file.
  if (type.attachment_required) {
    throw new HttpError(
      501,
      'UPLOADS_NOT_IMPLEMENTED',
      'Pengajuan jenis ini membutuhkan lampiran. Fitur upload belum tersedia.'
    );
  }

  validateRequestPayload(type, body);

  if (idempotencyKey && !UUID_REGEX.test(idempotencyKey)) {
    throw new HttpError(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key harus berupa UUID');
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Jika key pernah digunakan, kembalikan request yang sudah dibuat.
    if (idempotencyKey) {
      const existing = await client.query(
        `
          SELECT id
          FROM requests
          WHERE employee_id = $1
            AND idempotency_key = $2
        `,
        [employeeId, idempotencyKey]
      );

      if (existing.rows[0]) {
        const result = await getRequestResult(client, existing.rows[0].id);
        await client.query('COMMIT');
        return result;
      }
    }

    const employee = await getEmployee(client, employeeId);
    const approvalFlow = buildApprovalFlow(type, employee);

    const insertRequest = await client.query(
      `
        INSERT INTO requests (
          employee_id,
          type,
          start_date,
          end_date,
          reason,
          details,
          working_days,
          current_step,
          idempotency_key
        )
        VALUES ($1, $2, $3, $4, $5, $6, NULL, 1, $7)
        ON CONFLICT (employee_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL
        DO NOTHING
        RETURNING id
      `,
      [
        employeeId,
        type.code,
        body.start_date || null,
        body.end_date || null,
        body.reason || null,
        JSON.stringify(body.details || {}),
        idempotencyKey || null,
      ]
    );

    // Menangani dua request bersamaan dengan key yang sama.
    if (!insertRequest.rows[0]) {
      const existing = await client.query(
        `
          SELECT id
          FROM requests
          WHERE employee_id = $1
            AND idempotency_key = $2
        `,
        [employeeId, idempotencyKey]
      );

      const result = await getRequestResult(client, existing.rows[0].id);
      await client.query('COMMIT');
      return result;
    }

    const requestId = insertRequest.rows[0].id;

    for (const step of approvalFlow) {
      await client.query(
        `
          INSERT INTO request_steps (
            request_id,
            step,
            step_type,
            approver_id,
            status
          )
          VALUES ($1, $2, $3, $4, $5)
        `,
        [
          requestId,
          step.step,
          step.step_type,
          step.approver_id,
          step.step === 1 ? 'pending' : 'waiting',
        ]
      );
    }

    const result = await getRequestResult(client, requestId);

    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}


async function getRequests(employeeId, query = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(
    50,
    Math.max(1, Number.parseInt(query.limit, 10) || 10)
  );
  const offset = (page - 1) * limit;

  const conditions = ['r.employee_id = $1'];
  const values = [employeeId];

  // Filter berdasarkan status
  if (query.status) {
    const allowedStatuses = [
      'pending',
      'approved',
      'rejected',
      'cancelled',
    ];

    if (!allowedStatuses.includes(query.status)) {
      throw new HttpError(
        400,
        'INVALID_STATUS',
        'Filter status tidak valid'
      );
    }

    values.push(query.status);
    conditions.push(`r.status = $${values.length}`);
  }

  // Filter berdasarkan jenis pengajuan
  if (query.type) {
    const typeExists = REQUEST_TYPES.some(
      (item) => item.code === query.type
    );

    if (!typeExists) {
      throw new HttpError(
        400,
        'INVALID_REQUEST_TYPE',
        'Jenis pengajuan tidak valid'
      );
    }

    values.push(query.type);
    conditions.push(`r.type = $${values.length}`);
  }

  const whereClause = conditions.join(' AND ');

  const countResult = await pool.query(
    `
      SELECT COUNT(*)::int AS total
      FROM requests r
      WHERE ${whereClause}
    `,
    values
  );

  const total = countResult.rows[0].total;

  const dataResult = await pool.query(
    `
      SELECT
        r.id,
        r.type,
        r.status,
        TO_CHAR(r.start_date, 'YYYY-MM-DD') AS start_date,
        TO_CHAR(r.end_date, 'YYYY-MM-DD') AS end_date,
        r.reason,
        r.working_days,
        r.current_step,
        r.created_at
      FROM requests r
      WHERE ${whereClause}
      ORDER BY r.created_at DESC
      LIMIT $${values.length + 1}
      OFFSET $${values.length + 2}
    `,
    [...values, limit, offset]
  );

  const items = dataResult.rows.map((request) => {
    const type = REQUEST_TYPES.find(
      (item) => item.code === request.type
    );

    return {
      ...request,
      type_name: type?.name || request.type,
    };
  });

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      total_pages: Math.ceil(total / limit),
    },
  };
}


module.exports = { createRequest, getRequests };
