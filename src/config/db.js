const { Pool, types } = require('pg');

// Kolom DATE dikirim apa adanya ('YYYY-MM-DD'), bukan Date JS yang berubah jadi
// timestamp UTC (misalnya "2026-12-10T00:00:00.000Z") dan bisa bergeser satu hari.
types.setTypeParser(types.builtins.DATE, (value) => value);

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
});

module.exports = pool;
