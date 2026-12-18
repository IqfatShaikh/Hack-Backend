import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';
import {
  MEDIA_ALLOWED_IMAGE_MIMES,
  MEDIA_ALLOWED_VIDEO_MIMES,
  MEDIA_MAX_IMAGE_BYTES,
  MEDIA_MAX_VIDEO_BYTES,
} from '../constants/incidents.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_UPLOAD_DIR = path.resolve(__dirname, '../../uploads/incidents');

if (env.cloudinary.isConfigured) {
  cloudinary.config({
    cloud_name: env.cloudinary.cloudName,
    api_key: env.cloudinary.apiKey,
    api_secret: env.cloudinary.apiSecret,
    secure: true,
  });
}

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
};

const ALLOWED_EXTENSIONS_BY_MIME = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'video/mp4': ['.mp4', '.m4v'],
  'video/quicktime': ['.mov'],
  'video/webm': ['.webm'],
};

/**
 * Verifies file header magic bytes match the declared MIME type so spoofed MIME uploads are rejected.
 *
 * @param {Buffer} buffer
 * @param {string} mimetype
 * @returns {boolean}
 */
export const hasValidMagicBytes = (buffer, mimetype) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return false;
  }

  switch (mimetype) {
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      return (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case 'image/webp':
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'video/mp4':
    case 'video/quicktime':
      return buffer.length >= 8 && buffer.subarray(4, 8).toString('ascii') === 'ftyp';
    case 'video/webm':
      return (
        buffer[0] === 0x1a &&
        buffer[1] === 0x45 &&
        buffer[2] === 0xdf &&
        buffer[3] === 0xa3
      );
    default:
      return false;
  }
};

/**
 * Rejects path traversal tokens and validates optional file extensions against MIME allowlist.
 *
 * @param {string|undefined} originalName
 * @param {string} mimetype
 */
const validateOriginalFilename = (originalName, mimetype) => {
  if (!originalName || typeof originalName !== 'string') {
    return;
  }

  if (
    originalName.includes('\0') ||
    originalName.includes('..') ||
    originalName.includes('/') ||
    originalName.includes('\\')
  ) {
    throw ApiError.badRequest('Invalid file name');
  }

  const ext = path.extname(originalName).toLowerCase();
  const allowedExts = ALLOWED_EXTENSIONS_BY_MIME[mimetype] || [];
  if (ext && !allowedExts.includes(ext)) {
    throw ApiError.badRequest('File extension does not match declared media format');
  }
};

/**
 * Validates file type, signature magic bytes, extension, and per-type size limits before storage.
 *
 * @param {Express.Multer.File} file
 * @returns {{ mediaType: 'IMAGE'|'VIDEO', resourceType: 'image'|'video' }}
 */
export const validateMediaFile = (file) => {
  if (!file) {
    throw ApiError.badRequest(API_MESSAGES.MEDIA_FILE_REQUIRED);
  }

  if (!file.buffer || file.size <= 0) {
    throw ApiError.badRequest('Uploaded media file cannot be empty');
  }

  const isImage = MEDIA_ALLOWED_IMAGE_MIMES.includes(file.mimetype);
  const isVideo = MEDIA_ALLOWED_VIDEO_MIMES.includes(file.mimetype);

  if (!isImage && !isVideo) {
    throw ApiError.badRequest(API_MESSAGES.MEDIA_INVALID_TYPE);
  }

  validateOriginalFilename(file.originalname, file.mimetype);

  if (!hasValidMagicBytes(file.buffer, file.mimetype)) {
    throw ApiError.badRequest(
      'Uploaded file signature does not match the declared image or video format'
    );
  }

  if (isImage && file.size > MEDIA_MAX_IMAGE_BYTES) {
    throw ApiError.badRequest('Image size must not exceed 10 MB');
  }

  if (isVideo && file.size > MEDIA_MAX_VIDEO_BYTES) {
    throw ApiError.badRequest('Video size must not exceed 50 MB');
  }

  return {
    mediaType: isImage ? 'IMAGE' : 'VIDEO',
    resourceType: isImage ? 'image' : 'video',
  };
};

const uploadToCloudinary = (file, resourceType) => {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: env.cloudinary.folder,
        resource_type: resourceType,
      },
      (error, result) => {
        if (error) {
          return reject(error);
        }
        return resolve({
          mediaUrl: result.secure_url,
          publicId: result.public_id,
        });
      }
    );

    stream.end(file.buffer);
  });
};

const uploadToLocalFallback = async (file) => {
  await fs.mkdir(LOCAL_UPLOAD_DIR, { recursive: true });
  const ext = MIME_TO_EXT[file.mimetype] || '.bin';
  const filename = `${crypto.randomUUID()}${ext}`;
  const fullPath = path.join(LOCAL_UPLOAD_DIR, filename);

  await fs.writeFile(fullPath, file.buffer);

  return {
    mediaUrl: `/uploads/incidents/${filename}`,
    publicId: `local:${filename}`,
  };
};

/**
 * Uploads a validated media file to Cloudinary (if configured) or local fallback storage.
 *
 * @param {Express.Multer.File} file
 * @returns {Promise<{ mediaUrl: string, publicId: string, mediaType: 'IMAGE'|'VIDEO', mimeType: string, fileSizeBytes: number }>}
 */
export const storeIncidentMediaFile = async (file) => {
  const { mediaType, resourceType } = validateMediaFile(file);

  try {
    const stored = env.cloudinary.isConfigured
      ? await uploadToCloudinary(file, resourceType)
      : await uploadToLocalFallback(file);

    return {
      mediaUrl: stored.mediaUrl,
      publicId: stored.publicId,
      mediaType,
      mimeType: file.mimetype,
      fileSizeBytes: file.size,
    };
  } catch (error) {
    logger.error('Incident media storage upload failed', { message: error.message });
    throw ApiError.internal('Failed to upload media file. Please try again.');
  }
};

/**
 * Deletes a stored asset (used for rollback if database persistence fails).
 *
 * @param {string|null} publicId
 * @param {'IMAGE'|'VIDEO'|'DOCUMENT'} mediaType
 */
export const deleteStoredAsset = async (publicId, mediaType = 'IMAGE') => {
  if (!publicId) {
    return;
  }

  try {
    if (publicId.startsWith('local:')) {
      const safeFilename = path.basename(publicId.slice('local:'.length));
      await fs.unlink(path.join(LOCAL_UPLOAD_DIR, safeFilename)).catch(() => {});
      return;
    }

    if (env.cloudinary.isConfigured) {
      await cloudinary.uploader.destroy(publicId, {
        resource_type: mediaType === 'VIDEO' ? 'video' : 'image',
      });
    }
  } catch (error) {
    logger.warn('Failed to roll back uploaded media asset', {
      publicId,
      message: error.message,
    });
  }
};
