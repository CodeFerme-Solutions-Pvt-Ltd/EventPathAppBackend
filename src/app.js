import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { config } from './config/envConfig.js';
import {
  otpRateLimiter,
  authRateLimiter,
  writeRateLimiter,
  apiRateLimiter,
} from './middlewares/rateLimitMiddleware.js';

// Route modules
import otpRoute from './routes/otpRoute.js';
import registrationRoute from './routes/registrationRoute.js';
import loginRoute from './routes/loginRoute.js';
import passwordActionsRoute from './routes/passwordActionsRoute.js';
import profileRoute from './routes/profileRoute.js';
import eventRoute from './routes/eventRoute.js';
import starRoute from './routes/starRoute.js';
import ticketRoute from './routes/ticketRoute.js';
import preferencesRoute from './routes/preferencesRoute.js';
import appDataRoute from './routes/appDataRoute.js';
import ambassadorRoute from './routes/ambassadorRoute.js';
import hiringAlertRoute from './routes/hiringAlertRoute.js';

const app = express();

// Trust the first proxy hop (Nginx on Lightsail) so req.ip reflects client IP
app.set('trust proxy', 1);

// Standard middlewares
const localOriginPattern = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser requests (e.g. Flutter mobile app, curl, server-to-server)
    if (!origin) return callback(null, true);

    if (config.corsAllowedOrigins.length > 0) {
      return callback(null, config.corsAllowedOrigins.includes(origin));
    }

    // When CORS_ALLOWED_ORIGINS is unset: allow localhost only in dev/test; deny browser origins in prod/staging
    if (config.nodeEnv !== 'production' && config.nodeEnv !== 'staging' && localOriginPattern.test(origin)) {
      return callback(null, true);
    }

    return callback(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: false,
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Health-check root endpoint (excluded from rate limiting)
app.get('/', (req, res) => {
  res.status(200).json({
    status: 'online',
    message: 'EventPath AWS Backend API (Lightsail + PostgreSQL) is running.',
    timestamp: new Date().toISOString()
  });
});

// Apply targeted rate limits before route handlers
app.use('/api/otp', otpRateLimiter);
app.use('/api/auth/send-otp', otpRateLimiter);
app.use('/api/auth/verify-otp', otpRateLimiter);
app.use('/api/auth/forgot-password', otpRateLimiter);
app.use('/api/auth/verify-forgot-password-otp', otpRateLimiter);
app.use('/api/auth/password-actions/forgot-password', otpRateLimiter);
app.use('/api/auth/password-actions/verify-otp', otpRateLimiter);

app.use('/api/registration', authRateLimiter);
app.use('/api/auth/login', authRateLimiter);
app.use('/api/auth/register', authRateLimiter);
app.use('/api/auth/register-ambassador', authRateLimiter);
app.use('/api/auth/reset-password', authRateLimiter);
app.use('/api/auth/password-actions/reset-password', authRateLimiter);

app.use('/api/events/add-event', writeRateLimiter);
app.use('/api/tickets/create', writeRateLimiter);
app.use('/api/tickets/submit', writeRateLimiter);
app.use('/api/ambassadors/request', writeRateLimiter);

app.use('/api', apiRateLimiter);

// 1. OTP routes
app.use('/api/otp', otpRoute);
app.use('/api/auth', otpRoute); // Fallback for old /auth paths

// 2. Registration routes
app.use('/api/registration', registrationRoute);
app.use('/api/auth', registrationRoute); // Fallback for old /auth paths

// 3. Login routes
app.use('/api/auth', loginRoute);

// 4. Password Actions routes
app.use('/api/auth', passwordActionsRoute);

// 5. Profile routes
app.use('/api/my/profile', profileRoute);

// 6. App configuration & taxonomy routes
app.use('/api/app-data', appDataRoute);

// 7. Event preferences registered BEFORE wildcard event routes to avoid routing clash
app.use('/api/events/preferences', preferencesRoute);

// 8. Event routes
app.use('/api/events', eventRoute);

// 9. Star/Bookmark routes
app.use('/api/stars', starRoute);

// 10. Ticket routes
app.use('/api/tickets', ticketRoute);

// 11. Ambassador routes (Find Ambassadors)
app.use('/api/ambassadors', ambassadorRoute);

// 12. Hiring Alerts routes
app.use('/api/hiring-alerts', hiringAlertRoute);

// Global Error Handler
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Uploaded file exceeds the 10MB size limit.'
      : err.code === 'LIMIT_FILE_COUNT'
        ? 'Too many files uploaded in a single request.'
        : (err.message || 'Invalid file upload request.');
    return res.status(status).json({ error: message });
  }

  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request payload too large.' });
  }

  console.error('Unhandled server error:', err);
  res.status(err.status || 500).json({
    error: err.message || 'An unexpected error occurred on the server.'
  });
});

export default app;
