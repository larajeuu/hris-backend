const requestEffects = require('./request-effects.service');
const pool = require('../config/db');
const REQUEST_TYPES = require('../config/requestTypes');
const HttpError = require('../utils/httpError');
const notificationDispatcher = require('./notification.dispatcher');
const { signFileUrl } = require('./files.service');


async function notifyEmployee(employeeId, notification) {
  if (!employeeId) return;

  // employeeId berasal dari tabel employees.
  // Ambil users.id karena notifications.user_id mereferensikan users.id.
  const result = await pool.query(
    `SELECT id
     FROM users
     WHERE employee_id = $1
       AND is_active = TRUE
     LIMIT 1`,
    [employeeId]
  );

  const userId = result.rows[0]?.id;
  if (!userId) return;

  await notificationDispatcher.dispatchNotification({
    userId,
    ...notification
  });
}

async function notifyHrUsers(notification) {
  const result = await pool.query(
    `SELECT id
     FROM users
     WHERE role = 'hr'
       AND is_active = TRUE`,
  );

  for (const user of result.rows) {
    await notificationDispatcher.dispatchNotification({
      userId: user.id,
      ...notification
    });
  }
}

async function notifyApprover(step, notification) {
  if (step.step_type === 'hr') {
    await notifyHrUsers(notification);
    return;
  }

  await notifyEmployee(step.approver_id, notification);
}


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

  if (['half_day', 'late_arrival', 'early_leave', 'out_of_office', 'overtime', 'attendance_correction'].includes(type.code)) {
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
        e.name,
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

async function getRequestResult(client, requestId, baseUrl) {
  const requestResult = await client.query(
    `SELECT r.id, r.type, r.status, r.start_date, r.end_date, r.reason,
            r.working_days, r.current_step, r.details, r.created_at
     FROM requests r WHERE r.id = $1`,
    [requestId]
  );
  const request = requestResult.rows[0];
  if (!request) return null;

  const stepsResult = await client.query(
    `SELECT rs.step, rs.step_type, rs.approver_id, e.name AS approver_name,
            rs.status, rs.decided_at, rs.note
     FROM request_steps rs
     LEFT JOIN employees e ON e.id = rs.approver_id
     WHERE rs.request_id = $1
     ORDER BY rs.step ASC`,
    [requestId]
  );

  const attachmentsResult = await client.query(
    `SELECT f.id, f.name, f.mime, f.size
     FROM request_attachments ra JOIN files f ON f.id = ra.file_id
     WHERE ra.request_id = $1`,
    [requestId]
  );

  // Surat balasan HR (Surat Keterangan Kerja) disimpan di details.reply_file_id
  let reply = null;
  const replyId = request.details && request.details.reply_file_id;
  if (replyId) {
    const rf = await client.query('SELECT id, name, mime, size FROM files WHERE id = $1', [replyId]);
    if (rf.rows[0]) {
      reply = {
        ...rf.rows[0],
        size: Number(rf.rows[0].size),
        ...(baseUrl ? { url: signFileUrl(rf.rows[0].id, baseUrl) } : {}),
      };
    }
  }

  const type = REQUEST_TYPES.find((item) => item.code === request.type);

  return {
    ...request,
    type_name: type?.name || request.type,
    steps: stepsResult.rows.map((step) => ({
      step: step.step,
      type: step.step_type,
      approver: step.approver_id ? { id: step.approver_id, name: step.approver_name } : null,
      status: step.status,
      decided_at: step.decided_at,
      note: step.note,
    })),
    attachments: attachmentsResult.rows.map((a) => ({
      ...a,
      size: Number(a.size),
      ...(baseUrl ? { url: signFileUrl(a.id, baseUrl) } : {}),
    })),
    reply_attachment: reply,
  };
}

async function createRequest(employeeId, body, idempotencyKey) {
  const type = REQUEST_TYPES.find((item) => item.code === body.type);

  if (!type) {
    throw new HttpError(400, 'INVALID_REQUEST_TYPE', 'Jenis pengajuan tidak valid');
  }

  const attachmentIds = [...new Set(Array.isArray(body.attachment_ids) ? body.attachment_ids : [])];
  if (type.attachment_required && attachmentIds.length === 0) {
    throw new HttpError(400, 'ATTACHMENT_REQUIRED', 'Pengajuan jenis ini wajib melampirkan berkas', {
      attachment_ids: 'Wajib diisi',
    });
  }
  if (attachmentIds.length > 5 || attachmentIds.some((id) => !UUID_REGEX.test(id))) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'attachment_ids tidak valid');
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

    if (attachmentIds.length) {
      const owned = await client.query(
        `SELECT f.id
         FROM files f JOIN users u ON u.id = f.owner_user_id
         WHERE f.id = ANY($1::uuid[]) AND u.employee_id = $2
           AND f.used_at IS NULL AND f.expires_at > NOW()`,
        [attachmentIds, employeeId]
      );
      if (owned.rowCount !== attachmentIds.length) {
        throw new HttpError(422, 'INVALID_ATTACHMENT', 'Berkas lampiran tidak ditemukan, sudah dipakai, atau kedaluwarsa');
      }
      await client.query(
        `INSERT INTO request_attachments (request_id, file_id) SELECT $1, UNNEST($2::uuid[])`,
        [requestId, attachmentIds]
      );
      await client.query('UPDATE files SET used_at = NOW() WHERE id = ANY($1::uuid[])', [attachmentIds]);
    }

    await requestEffects.setWorkingDays(client, requestId, type, employeeId);

    const result = await getRequestResult(client, requestId);

    await client.query('COMMIT');

    try {
      const firstApprover = approvalFlow[0];

      if (firstApprover) {
        await notifyApprover(firstApprover, {
          event: 'request.submitted',
          title: 'Pengajuan Baru',
          body: `Ada pengajuan baru dari ${employee.name} yang menunggu persetujuan Anda.`,
          deepLink: `hris://requests/${requestId}`,
        });
      }
    } catch (error) {
      console.error(
        'Notifikasi request.submitted gagal: ',
        error.message
      );
    }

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
        r.created_at,
        (SELECT COUNT(*)::int FROM request_attachments ra WHERE ra.request_id = r.id)
          + CASE WHEN r.details->>'reply_file_id' IS NOT NULL THEN 1 ELSE 0 END AS attachment_count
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


// Reimbursement tersimpan sebagai requests bertipe reimbursement; belum ada
// tabel pembayaran tersendiri. Karena itu nilai di bawah adalah status
// persetujuan klaim, bukan konfirmasi bahwa uangnya sudah ditransfer.
const STATUS_PEMBAYARAN = {
  pending: 'menunggu_persetujuan',
  approved: 'disetujui_untuk_dibayar',
  rejected: 'ditolak',
  cancelled: 'dibatalkan',
};

async function getReimbursements(employeeId, query = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, Number.parseInt(query.limit, 10) || 10));
  const offset = (page - 1) * limit;

  const conditions = ['r.employee_id = $1', "r.type = 'reimbursement'"];
  const values = [employeeId];

  if (query.status) {
    if (!Object.keys(STATUS_PEMBAYARAN).includes(query.status)) {
      throw new HttpError(400, 'INVALID_STATUS', 'Filter status tidak valid');
    }
    values.push(query.status);
    conditions.push('r.status = $' + values.length);
  }

  const where = conditions.join(' AND ');

  const totalRow = await pool.query(
    'SELECT COUNT(*)::int AS total FROM requests r WHERE ' + where,
    values
  );

  const { rows } = await pool.query(
    `SELECT r.id, r.status, r.reason, r.created_at,
            (SELECT MAX(rs.decided_at) FROM request_steps rs WHERE rs.request_id = r.id) AS decided_at,
            TO_CHAR(r.start_date, 'YYYY-MM-DD') AS claim_date,
            r.details->>'category' AS category,
            r.details->>'amount' AS amount,
            (SELECT COUNT(*)::int FROM request_attachments ra WHERE ra.request_id = r.id) AS attachment_count
     FROM requests r
     WHERE ` + where + `
     ORDER BY r.created_at DESC
     LIMIT $` + (values.length + 1) + ' OFFSET $' + (values.length + 2),
    [...values, limit, offset]
  );

  const total = totalRow.rows[0].total;
  return {
    items: rows.map((row) => ({
      id: row.id,
      claim_date: row.claim_date,
      category: row.category,
      amount: row.amount == null ? null : Number(row.amount),
      reason: row.reason,
      status: row.status,
      payment_status: STATUS_PEMBAYARAN[row.status] || 'tidak_diketahui',
      attachment_count: row.attachment_count,
      created_at: row.created_at,
      decided_at: row.decided_at,
    })),
    pagination: { page, limit, total, total_pages: Math.ceil(total / limit) },
  };
}

async function getRequestDetail(employeeId, userId, roles, requestId, baseUrl) {
  const isHr = Array.isArray(roles) && roles.includes('hr');

  const access = await pool.query(
    `
      SELECT r.id
      FROM requests r
      WHERE r.id = $1
        AND (
          r.employee_id = $2
          OR $3::boolean = true
          OR EXISTS (
            SELECT 1
            FROM request_steps rs
            WHERE rs.request_id = r.id
              AND rs.approver_id = $2
          )
        )
    `,
    [requestId, employeeId, isHr]
  );

  if (!access.rows[0]) {
    throw new HttpError(404, 'REQUEST_NOT_FOUND', 'Pengajuan tidak ditemukan');
  }

  const client = await pool.connect();

  try {
    return await getRequestResult(client, requestId, baseUrl);
  } finally {
    client.release();
  }
}

async function cancelRequest(employeeId, requestId) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `
        SELECT id, employee_id, status
        FROM requests
        WHERE id = $1
        FOR UPDATE
      `,
      [requestId]
    );

    const request = result.rows[0];

    if (!request || request.employee_id !== employeeId) {
      throw new HttpError(404, 'REQUEST_NOT_FOUND', 'Pengajuan tidak ditemukan');
    }

    if (request.status !== 'pending') {
      throw new HttpError(
        409,
        'ALREADY_DECIDED',
        'Pengajuan sudah diputuskan dan tidak dapat dibatalkan'
      );
    }

    await client.query(
      `
        UPDATE requests
        SET status = 'cancelled',
            updated_at = NOW()
        WHERE id = $1
      `,
      [requestId]
    );

    await client.query(
      `
        UPDATE request_steps
        SET status = 'skipped',
            updated_at = NOW()
        WHERE request_id = $1
          AND status IN ('pending', 'waiting')
      `,
      [requestId]
    );

    const data = await getRequestResult(client, requestId);

    await client.query('COMMIT');
    return data;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function getApprovals(user, query = {}) {
  const roles = Array.isArray(user.roles) ? user.roles : [];
  const isHr = roles.includes('hr');

  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, Number.parseInt(query.limit, 10) || 20));
  const offset = (page - 1) * limit;

  const conditions = [];
  const values = [];

  const status = query.status || 'pending';

  if (!['pending', 'done'].includes(status)) {
    throw new HttpError(400, 'INVALID_STATUS', 'Filter status approval tidak valid');
  }

  if (status === 'pending') {
    values.push(user.employee_id, isHr);

    conditions.push(`
      r.status = 'pending'
      AND rs.status = 'pending'
      AND (
        rs.approver_id = $1
        OR (rs.step_type = 'hr' AND $2::boolean = true)
      )
    `);
  } else {
    values.push(user.id);
    conditions.push(`
      rs.decided_by = $1
      AND rs.status IN ('approved', 'rejected')
    `);
  }

  if (query.type) {
    const validType = REQUEST_TYPES.some((item) => item.code === query.type);

    if (!validType) {
      throw new HttpError(400, 'INVALID_REQUEST_TYPE', 'Jenis pengajuan tidak valid');
    }

    values.push(query.type);
    conditions.push(`r.type = $${values.length}`);
  }

  if (query.employee_id) {
    values.push(query.employee_id);
    conditions.push(`r.employee_id = $${values.length}`);
  }

  const whereClause = conditions.join(' AND ');

  const baseQuery = `
    FROM requests r
    JOIN request_steps rs ON rs.request_id = r.id
    JOIN employees e ON e.id = r.employee_id
    WHERE ${whereClause}
  `;

  const countResult = await pool.query(
    `SELECT COUNT(*)::int AS total ${baseQuery}`,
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
        r.working_days,
        r.current_step,
        r.created_at,
        (SELECT COUNT(*)::int FROM request_attachments ra WHERE ra.request_id = r.id)
          + CASE WHEN r.details->>'reply_file_id' IS NOT NULL THEN 1 ELSE 0 END AS attachment_count,
        e.id AS employee_id,
        e.name AS employee_name,
        e.department AS employee_department,
        rs.step_type AS my_step_type
      ${baseQuery}
      ORDER BY r.created_at DESC
      LIMIT $${values.length + 1}
      OFFSET $${values.length + 2}
    `,
    [...values, limit, offset]
  );

  return {
    items: dataResult.rows.map((row) => ({
      id: row.id,
      type: row.type,
      type_name: REQUEST_TYPES.find((item) => item.code === row.type)?.name || row.type,
      status: row.status,
      employee: {
        id: row.employee_id,
        name: row.employee_name,
        department: row.employee_department,
      },
      start_date: row.start_date,
      end_date: row.end_date,
      working_days: row.working_days,
      current_step: row.current_step,
      my_step_type: row.my_step_type,
      created_at: row.created_at,
      attachment_count: row.attachment_count,
    })),
    meta: {
      page,
      per_page: limit,
      total,
      total_pages: Math.ceil(total / limit),
    },
  };
}

async function getApprovalsCount(user) {
  const roles = Array.isArray(user.roles) ? user.roles : [];
  const isHr = roles.includes('hr');

  const result = await pool.query(
    `
      SELECT COUNT(*)::int AS pending
      FROM requests r
      JOIN request_steps rs ON rs.request_id = r.id
      WHERE r.status = 'pending'
        AND rs.status = 'pending'
        AND (
          rs.approver_id = $1
          OR (rs.step_type = 'hr' AND $2::boolean = true)
        )
    `,
    [user.employee_id, isHr]
  );

  return { pending: result.rows[0].pending };
}

function calculateWorkingDays(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);

  let total = 0;

  for (
    const date = new Date(start);
    date <= end;
    date.setUTCDate(date.getUTCDate() + 1)
  ) {
    const day = date.getUTCDay();

    if (day !== 0 && day !== 6) {
      total += 1;
    }
  }

  return total;
}

async function decideRequest(user, requestId, body, decision) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Kunci pengajuan agar tidak diproses dua kali secara bersamaan.
    const requestResult = await client.query(
      `
        SELECT *
        FROM requests
        WHERE id = $1
        FOR UPDATE
      `,
      [requestId]
    );

    const request = requestResult.rows[0];

    if (!request) {
      throw new HttpError(
        404,
        'REQUEST_NOT_FOUND',
        'Pengajuan tidak ditemukan'
      );
    }

    if (request.status !== 'pending') {
      throw new HttpError(
        409,
        'ALREADY_DECIDED',
        'Pengajuan sudah diputuskan'
      );
    }

    // Ambil tahap yang sedang aktif.
    const stepResult = await client.query(
      `
        SELECT *
        FROM request_steps
        WHERE request_id = $1
          AND step = $2
        FOR UPDATE
      `,
      [requestId, request.current_step]
    );

    const activeStep = stepResult.rows[0];

    if (!activeStep || activeStep.status !== 'pending') {
      throw new HttpError(
        409,
        'ALREADY_DECIDED',
        'Tahap approval sudah diproses'
      );
    }

    // Validasi hak akses approver.
    const roles = Array.isArray(user.roles) ? user.roles : [];

    const isAuthorized =
      activeStep.step_type === 'supervisor'
        ? activeStep.approver_id === user.employee_id
        : activeStep.step_type === 'hr' && roles.includes('hr');

    if (!isAuthorized) {
      throw new HttpError(
        409,
        'NOT_CURRENT_APPROVER',
        'Kamu bukan approver pada tahap ini'
      );
    }

    // Reject wajib memiliki catatan.
    if (
      decision === 'rejected' &&
      (!body.note || !body.note.trim())
    ) {
      throw new HttpError(
        422,
        'NOTE_REQUIRED',
        'Catatan penolakan wajib diisi'
      );
    }

    // Surat balasan employment letter membutuhkan attachment.
    if (
      decision === 'approved' &&
      request.type === 'employment_letter' &&
      activeStep.step_type === 'hr' &&
      !body.reply_attachment_id
    ) {
      throw new HttpError(
        422,
        'REPLY_FILE_REQUIRED',
        'Lampiran surat balasan HR wajib diisi'
      );
    }

    // Simpan surat balasan HR pada pengajuan
    if (
      decision === 'approved' &&
      request.type === 'employment_letter' &&
      activeStep.step_type === 'hr'
    ) {
      const fileId = body.reply_attachment_id;
      if (!UUID_REGEX.test(fileId)) {
        throw new HttpError(422, 'INVALID_ATTACHMENT', 'Lampiran surat balasan tidak valid');
      }
      const owned = await client.query(
        `SELECT id FROM files
         WHERE id = $1 AND owner_user_id = $2 AND used_at IS NULL AND expires_at > NOW()`,
        [fileId, user.id]
      );
      if (!owned.rows[0]) {
        throw new HttpError(422, 'INVALID_ATTACHMENT', 'Berkas balasan tidak ditemukan, sudah dipakai, atau kedaluwarsa');
      }
      await client.query('UPDATE files SET used_at = NOW() WHERE id = $1', [fileId]);
      await client.query(
        'UPDATE requests SET details = $2, updated_at = NOW() WHERE id = $1',
        [requestId, JSON.stringify({ ...(request.details || {}), reply_file_id: fileId })]
      );
    }

    // Simpan keputusan tahap aktif.
    await client.query(
      `
        UPDATE request_steps
        SET status = $1,
            decided_by = $2,
            decided_at = NOW(),
            note = $3,
            updated_at = NOW()
        WHERE id = $4
      `,
      [
        decision,
        user.id,
        body.note?.trim() || null,
        activeStep.id,
      ]
    );

    // Jika ditolak, hentikan seluruh tahap berikutnya.
    if (decision === 'rejected') {
      await client.query(
        `
          UPDATE requests
          SET status = 'rejected',
              updated_at = NOW()
          WHERE id = $1
        `,
        [requestId]
      );

      await client.query(
        `
          UPDATE request_steps
          SET status = 'skipped',
              updated_at = NOW()
          WHERE request_id = $1
            AND status IN ('pending', 'waiting')
        `,
        [requestId]
      );

      const data = await getRequestResult(client, requestId);

      await client.query('COMMIT');

      try {
        await notifyEmployee(request.employee_id, {
          event: 'request.rejected',
          title: 'Pengajuan Ditolak',
          body: 'Pengajuan kamu telah ditolak',
          deepLink: `hris://requests/${requestId}`,
        });
      } catch (error) {
        console.error('Notifikasi request.rejected gagal: ', error.message);
      }

      return data;
    }

    // Cari tahap berikutnya.
    const nextStepResult = await client.query(
      `
        SELECT *
        FROM request_steps
        WHERE request_id = $1
          AND step > $2
        ORDER BY step ASC
        LIMIT 1
      `,
      [requestId, request.current_step]
    );

    const nextStep = nextStepResult.rows[0];

    // Jika masih ada tahap berikutnya, aktifkan tahap tersebut.
    if (nextStep) {
      await client.query(
        `
          UPDATE request_steps
          SET status = 'pending',
              updated_at = NOW()
          WHERE id = $1
        `,
        [nextStep.id]
      );

      await client.query(
        `
          UPDATE requests
          SET current_step = $2,
              updated_at = NOW()
          WHERE id = $1
        `,
        [requestId, nextStep.step]
      );

      const nextApproverResult = nextStep.approver_id
        ? await client.query(
            'SELECT name FROM employees WHERE id = $1',
            [nextStep.approver_id]
          )
        : null;

      const data = {
        id: requestId,
        status: 'pending',
        current_step: nextStep.step,
        next_approver: {
          type: nextStep.step_type,
          name: nextApproverResult?.rows[0]?.name || null,
        },
      };

      await client.query('COMMIT');

      try {
        await notifyApprover(nextStep, {
          event: 'request.forwarded',
          title: 'Pengajuan Menunggu Persetujuan',
          body: 'Ada pengajuan yang membutuhkan persetujuan kamu',
          deepLink: `hris://requests/${requestId}`,
        });
      } catch (error) {
        console.error('Notifikasi request.forwarded gagal: ', error.message);
      }

      return data;
    }

    // Tahap terakhir: terapkan kuota cuti tahunan.
    if (request.type === 'annual_leave') {
      const workingDays = request.working_days || (await requestEffects.workingDaysOf(client, requestId));

      const quotaResult = await client.query(
        `
          UPDATE employees
          SET quota_remaining = quota_remaining - $1,
              updated_at = NOW()
          WHERE id = $2
            AND quota_remaining >= $1
          RETURNING quota_remaining
        `,
        [workingDays, request.employee_id]
      );

      if (!quotaResult.rows[0]) {
        throw new HttpError(
          422,
          'QUOTA_INSUFFICIENT',
          'Sisa kuota cuti tidak mencukupi'
        );
      }

      await client.query(
        `
          UPDATE requests
          SET working_days = $2
          WHERE id = $1
        `,
        [requestId, workingDays]
      );
    }

    await client.query(
      `
        UPDATE requests
        SET status = 'approved',
            updated_at = NOW()
        WHERE id = $1
      `,
      [requestId]
    );

    await requestEffects.applyApproved(client, request);

    const data = await getRequestResult(client, requestId);

    await client.query('COMMIT');

    try {
      await notifyEmployee(request.employee_id, {
        event: 'request.approved',
        title: 'Pengajuan Disetujui',
        body: 'Pengajuan kamu telah disetujui',
        deepLink: `hris://requests/${requestId}`,
      });
    } catch (error) {
      console.error('Notifikasi request.approved gagal: ', error.message);
    }

    return data;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function approveRequest(user, requestId, body = {}) {
  return decideRequest(user, requestId, body, 'approved');
}

async function rejectRequest(user, requestId, body = {}) {
  return decideRequest(user, requestId, body, 'rejected');
}

module.exports = {
  createRequest,
  getRequests,
  getReimbursements,
  getRequestDetail,
  cancelRequest,
  getApprovals,
  getApprovalsCount,
  approveRequest,
  rejectRequest,
};