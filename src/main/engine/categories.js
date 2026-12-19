'use strict';
const path = require('path');

const MAP = {
  Video: ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg', 'ts'],
  Music: ['mp3', 'flac', 'wav', 'aac', 'ogg', 'm4a', 'wma', 'opus'],
  Images: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'tiff', 'heic', 'raw'],
  Documents: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'epub', 'csv', 'rtf', 'odt'],
  Archives: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz', 'iso', 'img'],
  Programs: ['exe', 'msi', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'appimage', 'bat', 'sh']
};

const LOOKUP = new Map();
for (const [cat, exts] of Object.entries(MAP)) for (const e of exts) LOOKUP.set(e, cat);

function categoryFor(filename) {
  const ext = path.extname(filename || '').slice(1).toLowerCase();
  return LOOKUP.get(ext) || 'Other';
}

module.exports = { categoryFor, CATEGORIES: [...Object.keys(MAP), 'Torrents', 'Other'] };
