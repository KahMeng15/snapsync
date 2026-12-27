"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.config = exports.projectRoot = void 0;
exports.parseDurationMs = parseDurationMs;
exports.getOperatorBasePath = getOperatorBasePath;
exports.getShareBaseUrl = getShareBaseUrl;
exports.getShareBasePath = getShareBasePath;
exports.getShareApiBasePath = getShareApiBasePath;
const path_1 = __importDefault(require("path"));
const projectRoot = process.env.STORAGE_ROOT || path_1.default.resolve(process.cwd());
exports.projectRoot = projectRoot;
function parseDurationMs(duration, fallbackMs) {
    if (typeof duration === 'number')
        return duration;
    if (!duration || typeof duration !== 'string')
        return fallbackMs;
    const match = duration.trim().match(/^(\d+)\s*(ms|s|m|h|d|w|y)?$/i);
    if (!match)
        return fallbackMs;
    const val = parseInt(match[1], 10);
    const unit = (match[2] || 'ms').toLowerCase();
    switch (unit) {
        case 'ms': return val;
        case 's': return val * 1000;
        case 'm': return val * 60 * 1000;
        case 'h': return val * 60 * 60 * 1000;
        case 'd': return val * 24 * 60 * 60 * 1000;
        case 'w': return val * 7 * 24 * 60 * 60 * 1000;
        case 'y': return val * 365 * 24 * 60 * 60 * 1000;
        default: return fallbackMs;
    }
}
// Public URL of the operator page (e.g. https://kmeng.undo.it/apps/snapsync/operator).
// Only the path matters at runtime (asset prefixes, service worker scope, SPA fallback).
// Legacy var OPERATOR_BASE_PATH is read as a fallback for migration.
function getOperatorBasePath() {
    const raw = process.env.OPERATOR_BASE_URL || process.env.OPERATOR_BASE_PATH || '';
    try {
        const p = new URL(raw).pathname.replace(/\/+$/, '');
        return p;
    }
    catch {
        return raw.replace(/\/+$/, '');
    }
}
// Public URL of the share page (e.g. https://kmeng.undo.it/apps/snapsync/share).
// Legacy vars VITE_SHARE_BASE_URL / SHARE_BASE_PATH are read as fallbacks for migration.
function getShareBaseUrl() {
    if (process.env.SHARE_BASE_URL)
        return process.env.SHARE_BASE_URL;
    if (process.env.VITE_SHARE_BASE_URL)
        return process.env.VITE_SHARE_BASE_URL;
    if (process.env.SHARE_BASE_PATH) {
        return `http://localhost:${process.env.PORT || '3001'}${process.env.SHARE_BASE_PATH}`;
    }
    return 'http://localhost:3001/snapsync/share';
}
// Mount path of the share server WITHOUT the /share segment (e.g. /apps/snapsync),
// since the share app serves its UI at ${basePath}/share itself.
function getShareBasePath() {
    try {
        let p = new URL(getShareBaseUrl()).pathname.replace(/\/+$/, '');
        p = p.replace(/\/share$/i, '') || '/';
        return p === '/' ? '' : p;
    }
    catch {
        return '';
    }
}
// Mount path of the share API *inside* the /share segment (e.g. /apps/snapsync/share/api/share).
// The share server mounts its API at both ${basePath}/api/share and ${basePath}/share/api/share,
// so the under-/share form works even when a proxy only forwards /share (no nginx change needed).
function getShareApiBasePath() {
    const base = getShareBasePath();
    return `${base}/share/api/share`;
}
exports.config = {
    port: parseInt(process.env.PORT || '3000', 10),
    nodeEnv: process.env.NODE_ENV || 'development',
    isProduction: process.env.NODE_ENV === 'production',
    jwt: {
        secret: process.env.JWT_SECRET || 'dev-secret',
        refreshSecret: process.env.REFRESH_TOKEN_SECRET || 'dev-refresh',
        accessExpiry: process.env.JWT_ACCESS_EXPIRY || '24h',
        refreshExpiry: process.env.JWT_REFRESH_EXPIRY || '7d',
        get accessExpiryMs() {
            return parseDurationMs(this.accessExpiry, 24 * 60 * 60 * 1000);
        },
        get refreshExpiryMs() {
            return parseDurationMs(this.refreshExpiry, 7 * 24 * 60 * 60 * 1000);
        },
    },
    cookie: {
        domain: process.env.COOKIE_DOMAIN || undefined,
        path: process.env.COOKIE_PATH || '/',
        sameSite: (process.env.COOKIE_SAME_SITE || 'lax'),
        secure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
    },
    operator: {
        email: process.env.OPERATOR_EMAIL || 'operator@snapsync.local',
        password: process.env.OPERATOR_PASSWORD || 'admin123',
    },
    storage: {
        photos: path_1.default.join(projectRoot, 'storage/photos'),
        frames: path_1.default.join(projectRoot, 'storage/frames'),
        logs: path_1.default.join(projectRoot, 'storage/logs'),
    },
    eventPhotosDir: (eventId) => path_1.default.join(projectRoot, 'storage/photos', eventId),
    eventFrames: (eventId) => path_1.default.join(projectRoot, 'storage/frames', eventId),
    eventFramedPhotos: (eventId) => path_1.default.join(projectRoot, 'storage/photos', eventId, 'framed'),
    upload: {
        maxFileSize: 10 * 1024 * 1024,
        maxFiles: 10,
    },
    allowedOrigins: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'],
    rateLimit: {
        login: { max: 5, windowMs: 15 * 60 * 1000 },
        api: { max: 100, windowMs: 60 * 1000 },
    },
    security: {
        signedUrlSecret: process.env.SIGNED_URL_SECRET || 'dev-signed-url-secret',
    },
    imageProcessing: {
        webpQuality: 75,
        framedJpegQuality: 95,
        avifQuality: 60,
        thumbnailQuality: 80,
        stripQuality: 78,
        maxConcurrent: 3,
        thumbnailSize: 1920,
        gifFrameDelay: 500,
        gifMaxSize: 5 * 1024 * 1024,
    },
};
