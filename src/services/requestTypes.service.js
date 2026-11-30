const pool = require('../config/db');
const REQUEST_TYPES = require('../config/requestTypes');

async function getRequestTypes(employeeId) {
  const result = await pool.query(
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

  const employee = result.rows[0];

  if (!employee) {
    const HttpError = require('../utils/httpError');
    throw new HttpError(
      404,
      'EMPLOYEE_NOT_FOUND',
      'Data pegawai tidak ditemukan'
    );
  }

  return REQUEST_TYPES.map((item) => {
    const approvalFlow = [];
    let step = 1;

    if (item.approval.includes('supervisor')) {
      if (employee.supervisor_1_id && employee.supervisor_1_name) {
        approvalFlow.push({
          step: step++,
          type: 'supervisor',
          approver: {
            id: employee.supervisor_1_id,
            name: employee.supervisor_1_name,
          },
        });
      }

      if (employee.supervisor_2_id && employee.supervisor_2_name) {
        approvalFlow.push({
          step: step++,
          type: 'supervisor',
          approver: {
            id: employee.supervisor_2_id,
            name: employee.supervisor_2_name,
          },
        });
      }
    }

    if (item.approval.includes('hr') || approvalFlow.length === 0) {
      approvalFlow.push({
        step: step++,
        type: 'hr',
        approver: null,
      });
    }

    return {
      code: item.code,
      name: item.name,
      date_mode: item.date_mode,
      attachment_required: item.attachment_required,
      consumes_quota: item.consumes_quota,
      approval_flow: approvalFlow,
    };
  });
}

module.exports = { getRequestTypes };