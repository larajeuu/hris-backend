
const express = require('express');
const routes = require('./routes');
const requestId = require('./middlewares/requestId');
const notFound = require('./middlewares/notFound');
const errorHandler = require('./middlewares/errorHandler');
const cors = require('cors');

const app = express();

// Daftar origin yang diizinkan
const allowedOrigins = [
  'http://localhost:8081',
  'http://localhost:19006',
];

const corsOptions = {
  origin: (origin, callback) => {
    // Izinkan request dari Postman dan aplikasi native
    if (!origin) {
      return callback(null, true);
    }

    let hostname;

    try {
      hostname = new URL(origin).hostname;
    } catch {
      return callback(new Error('Invalid origin'));
    }

    // Izinkan Expo Web Preview
    const isExpoPreview = hostname.endsWith('.on.expo.app');

    // Izinkan origin yang terdaftar
    const isAllowed = allowedOrigins.includes(origin);

    if (isAllowed || isExpoPreview) {
      return callback(null, true);
    }

    return callback(new Error('Origin not allowed'));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 204,
};

// Middleware
app.use(requestId);

// CORS harus dipasang sebelum route
app.use(cors(corsOptions));

app.use(express.json());

// Routes
app.use('/v1', routes);

// Not found & error handler
app.use(notFound);
app.use(errorHandler);

module.exports = app;
