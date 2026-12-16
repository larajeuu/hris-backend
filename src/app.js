const express = require('express');
const cors = require('cors');
const routes = require('./routes');
const requestId = require('./middlewares/requestId');
const notFound = require('./middlewares/notFound');
const errorHandler = require('./middlewares/errorHandler');
const { jsonReplacer } = require('./utils/jsonTime');

const app = express();
app.set('json replacer', jsonReplacer); // timestamp di respons selalu +07:00

const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const corsOptions = {
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    return callback(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  maxAge: 86400, 
};

app.use(requestId);
app.use(cors(corsOptions));
app.use(express.json({ limit: '6mb' }));
app.use('/v1', routes);
app.use(notFound);
app.use(errorHandler);

module.exports = app;