import crypto from 'crypto';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from AWS-backend root directory
dotenv.config({ path: path.join(__dirname, '../../.env') });

const KNOWN_INSECURE_JWT_SECRETS = new Set([
  'eventpath_super_secure_jwt_secret_key_change_in_production',
  'secret',
  'changeme',
  'your_jwt_secret',
  'replace_with_independent_staging_jwt_secret',
]);

export function resolveJwtSecret(rawSecret = process.env.JWT_SECRET, nodeEnv = process.env.NODE_ENV || 'development') {
  const trimmed = typeof rawSecret === 'string' ? rawSecret.trim() : '';
  const isStrictEnv = nodeEnv === 'production' || nodeEnv === 'staging';
  const isPlaceholder = KNOWN_INSECURE_JWT_SECRETS.has(trimmed.toLowerCase()) ||
    trimmed.toLowerCase().startsWith('replace_with_');

  if (!trimmed || trimmed.length < 32 || isPlaceholder) {
    if (isStrictEnv) {
      throw new Error(
        `[Security] Invalid or missing JWT_SECRET for NODE_ENV="${nodeEnv}". ` +
        'Generate a strong secret with "openssl rand -hex 64" and set JWT_SECRET in .env.'
      );
    }
    console.warn('[Security] JWT_SECRET missing/placeholder in non-production mode; using ephemeral process secret.');
    return crypto.randomBytes(32).toString('hex');
  }

  return trimmed;
}

export function parseCorsAllowedOrigins(raw = process.env.CORS_ALLOWED_ORIGINS || '') {
  return String(raw)
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

const nodeEnv = process.env.NODE_ENV || 'development';

export const config = {
  port: parseInt(process.env.PORT || '5000', 10),
  nodeEnv,
  jwtSecret: resolveJwtSecret(process.env.JWT_SECRET, nodeEnv),
  corsAllowedOrigins: parseCorsAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS),
  whatsappMetaPhoneNumberId: process.env.WHATSAPP_META_PHONE_NUMBER_ID || '',
  whatsappMetaAccessToken: process.env.WHATSAPP_META_ACCESS_TOKEN || '',
  lightsailRegion: process.env.LIGHTSAIL_REGION || 'ap-south-1',
  lightsailBucketName: process.env.LIGHTSAIL_BUCKET_NAME || 'eventpath-media',
  lightsailEndpoint: process.env.LIGHTSAIL_ENDPOINT || 'https://ap-south-1.lightsailobjects.com',
};

export default config;
