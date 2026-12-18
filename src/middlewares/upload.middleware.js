import multer from 'multer';
import {
  MEDIA_ALLOWED_IMAGE_MIMES,
  MEDIA_ALLOWED_VIDEO_MIMES,
  MEDIA_MAX_VIDEO_BYTES,
} from '../constants/incidents.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from '../utils/ApiError.js';

const ALLOWED_MIMES = new Set([
  ...MEDIA_ALLOWED_IMAGE_MIMES,
  ...MEDIA_ALLOWED_VIDEO_MIMES,
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MEDIA_MAX_VIDEO_BYTES,
    files: 5,
  },
  fileFilter(req, file, cb) {
    if (!ALLOWED_MIMES.has(file.mimetype)) {
      return cb(ApiError.badRequest(API_MESSAGES.MEDIA_INVALID_TYPE));
    }
    return cb(null, true);
  },
});

const multerMiddleware = upload.fields([
  { name: 'file', maxCount: 5 },
  { name: 'files', maxCount: 5 },
  { name: 'media', maxCount: 5 },
]);

/**
 * Parses multipart image/video uploads and normalizes uploaded files onto req.uploadedFiles.
 */
export const uploadIncidentMedia = (req, res, next) => {
  multerMiddleware(req, res, (err) => {
    if (err) {
      return next(err);
    }

    const collected = [];
    if (req.file) {
      collected.push(req.file);
    }
    if (req.files && typeof req.files === 'object') {
      for (const fieldName of ['file', 'files', 'media']) {
        if (Array.isArray(req.files[fieldName])) {
          collected.push(...req.files[fieldName]);
        }
      }
    }

    req.uploadedFiles = collected;
    return next();
  });
};
