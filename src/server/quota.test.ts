import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAndIncrementQuota,
  DEFAULT_FEATURES,
  PLAN_LIMITS,
  validateUploadedFile,
  type ServerStoreState,
} from './quota';

test('validateUploadedFile accepts supported office, PDF, image, audio, and video formats', () => {
  assert.deepEqual(
    validateUploadedFile({ name: 'notes.pdf', mimeType: 'application/pdf', sizeBytes: 1024 }),
    { ok: true, category: 'document' },
  );
  assert.deepEqual(
    validateUploadedFile({ name: 'report.xlsx', mimeType: 'application/octet-stream', sizeBytes: 4096 }),
    { ok: true, category: 'spreadsheet' },
  );
  assert.deepEqual(
    validateUploadedFile({ name: 'photo.webp', mimeType: 'image/webp', sizeBytes: 5120 }),
    { ok: true, category: 'image' },
  );
});

test('validateUploadedFile rejects path traversal, empty files, oversized files, and executables', () => {
  assert.equal(
    validateUploadedFile({ name: '../secret.pdf', mimeType: 'application/pdf', sizeBytes: 100 }).ok,
    false,
  );
  assert.equal(
    validateUploadedFile({ name: 'empty.txt', mimeType: 'text/plain', sizeBytes: 0 }).ok,
    false,
  );
  assert.equal(
    validateUploadedFile({ name: 'huge.mp4', mimeType: 'video/mp4', sizeBytes: 30 * 1024 * 1024 }).ok,
    false,
  );
  assert.equal(
    validateUploadedFile({ name: 'malware.exe', mimeType: 'application/x-msdownload', sizeBytes: 1024 }).ok,
    false,
  );
});

test('checkAndIncrementQuota enforces daily limits and resets on new dateKey', () => {
  const store: ServerStoreState = {
    users: {},
    errors: [],
    features: { ...DEFAULT_FEATURES },
  };

  for (let i = 0; i < PLAN_LIMITS.free.fileUploads; i += 1) {
    const res = checkAndIncrementQuota(store, 'u1', 'fileUploads', 1, { dateKey: '2026-12-04' });
    assert.equal(res.allowed, true);
  }

  const blocked = checkAndIncrementQuota(store, 'u1', 'fileUploads', 1, { dateKey: '2026-12-04' });
  assert.equal(blocked.allowed, false);
  assert.match(blocked.error ?? '', /Daily FREE quota reached/);

  const nextDay = checkAndIncrementQuota(store, 'u1', 'fileUploads', 1, { dateKey: '2026-12-05' });
  assert.equal(nextDay.allowed, true);
  assert.equal(nextDay.counters.fileUploads, 1);
});
