import multer from 'multer';
import path from 'path';

// In-memory buffer storage - absolutely NO local disk writing (uploads go directly to Lightsail Bucket)
const memoryStorage = multer.memoryStorage();

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10MB per image
const MAX_FIELD_SIZE_BYTES = 2 * 1024 * 1024; // 2MB per text/JSON field
const MAX_POSTER_FILES = 10; // Posters + optional slab image

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const ALLOWED_IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
]);

function imageFileFilter(req, file, cb) {
  const mime = (file.mimetype || '').toLowerCase().trim();
  const ext = path.extname(file.originalname || '').toLowerCase().trim();

  const isAllowedMime = ALLOWED_IMAGE_MIMES.has(mime);
  const isOctetWithValidExt = mime === 'application/octet-stream' && ALLOWED_IMAGE_EXTENSIONS.has(ext);
  const isValidExt = !ext || ALLOWED_IMAGE_EXTENSIONS.has(ext);

  if ((isAllowedMime && isValidExt) || isOctetWithValidExt) {
    return cb(null, true);
  }

  const err = new Error('Invalid file type. Only JPEG, PNG, WebP, and GIF images are allowed.');
  err.status = 400;
  return cb(err, false);
}

const multiUpload = multer({
  storage: memoryStorage,
  fileFilter: imageFileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_POSTER_FILES,
    fields: 50,
    fieldSize: MAX_FIELD_SIZE_BYTES,
    parts: 60,
  },
});

const singleUpload = multer({
  storage: memoryStorage,
  fileFilter: imageFileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
    fields: 30,
    fieldSize: MAX_FIELD_SIZE_BYTES,
    parts: 32,
  },
});

function hasValidImageMagicBytes(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return true;
  // GIF: GIF87a / GIF89a
  if (buffer.length >= 6 && buffer.subarray(0, 3).toString('ascii') === 'GIF') return true;
  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  return false;
}

function withImageContentValidation(multerMiddleware) {
  return function validateUploadedImages(req, res, next) {
    multerMiddleware(req, res, (err) => {
      if (err) return next(err);

      const uploaded = [];
      if (req.file) uploaded.push(req.file);
      if (Array.isArray(req.files)) uploaded.push(...req.files);

      for (const file of uploaded) {
        if (!hasValidImageMagicBytes(file.buffer)) {
          const invalidErr = new Error('Invalid image file content.');
          invalidErr.status = 400;
          return next(invalidErr);
        }
      }
      return next();
    });
  };
}

/**
 * Middleware for event media (field names: 'posters', 'slabImage', etc.)
 */
export const uploadPosters = withImageContentValidation(multiUpload.any());

/**
 * Middleware for ambassador avatar (field name: 'picture')
 */
export const uploadAmbassadorPicture = withImageContentValidation(singleUpload.single('picture'));

/**
 * Middleware for support ticket attachment (field name: 'image')
 */
export const uploadTicketAttachment = withImageContentValidation(singleUpload.single('image'));

export default {
  uploadPosters,
  uploadAmbassadorPicture,
  uploadTicketAttachment,
};
