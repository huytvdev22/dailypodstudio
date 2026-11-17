'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SpeechProfileService } = require('../../electron/speech-profile-service.cjs');
const { writeAtomicJson } = require('../../electron/atomic-file.cjs');

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dps-speech-profile-test-'));
}

console.log('🧪 Bắt đầu Unit Test cho SpeechProfileService...');

const tempDir = createTempDir();
const syncedPath = path.join(tempDir, 'synced_speech_profiles.json');
writeAtomicJson(syncedPath, {
  activeProfileName: 'SyncedTech',
  profiles: {
    SyncedTech: {
      InputValue1: 'Minh',
      Voice1: 'Charon',
      InputValue2: 'Linh',
      Voice2: 'Aoede',
    },
  },
});

const events = [];
const service = new SpeechProfileService({
  userDataPath: tempDir,
  onChanged: (event) => events.push(event),
});

console.log('--- 1. Đọc merged profile ban đầu ---');
{
  const initial = service.getProfiles();
  assert.strictEqual(initial.activeProfileName, 'SyncedTech');
  assert.strictEqual(initial.profileSources.SyncedTech, 'synced');
  assert.strictEqual(initial.profiles.SyncedTech.InputValue1, 'Minh');
}

console.log('--- 2. Tạo profile local mới không ảnh hưởng file synced ---');
{
  const saved = service.saveProfile({
    name: 'Kênh Trung',
    setAsActive: true,
    profile: {
      InputValue1: '王亮',
      Voice1: 'Charon',
      InputValue2: '李明',
      Voice2: 'Aoede',
      scene: 'Studio podcast tiếng Trung',
      sampleContext: 'Nhịp độ tự nhiên',
    },
  });

  assert.strictEqual(saved.name, 'Kênh Trung');
  assert.strictEqual(saved.data.activeProfileName, 'Kênh Trung');
  assert.strictEqual(saved.data.profileSources['Kênh Trung'], 'local');
  assert.strictEqual(saved.data.profiles['Kênh Trung'].InputValue1, '王亮');
  assert.ok(events.some((e) => e.type === 'speech-profile.saved'));
}

console.log('--- 3. Giả lập Firestore Sync ghi đè synced_speech_profiles.json vẫn giữ profile local ---');
{
  writeAtomicJson(syncedPath, {
    activeProfileName: 'SyncedTech',
    profiles: {
      SyncedTech: {
        InputValue1: 'Nam',
        Voice1: 'Puck',
        InputValue2: 'Lan',
        Voice2: 'Kore',
      },
    },
  });

  const afterSync = service.getProfiles();
  assert.ok(afterSync.profiles['Kênh Trung'], 'Profile local phải được giữ nguyên sau sync.');
  assert.strictEqual(afterSync.activeProfileName, 'Kênh Trung');
  assert.strictEqual(afterSync.profiles.SyncedTech.InputValue1, 'Nam');
}

console.log('--- 4. Đổi tên profile và kiểm tra validate trùng nhân vật ---');
{
  assert.throws(
    () =>
      service.saveProfile({
        name: 'Bad',
        profile: {
          InputValue1: 'Minh',
          Voice1: 'Charon',
          InputValue2: 'minh',
          Voice2: 'Aoede',
        },
      }),
    (err) => err.code === 'VALIDATION_ERROR',
  );

  const renamed = service.saveProfile({
    name: 'Kênh Trung v2',
    originalName: 'Kênh Trung',
    profile: {
      InputValue1: '王亮',
      Voice1: 'Fenrir',
      InputValue2: '李明',
      Voice2: 'Leda',
    },
  });

  assert.ok(!renamed.data.profiles['Kênh Trung']);
  assert.ok(renamed.data.profiles['Kênh Trung v2']);
  assert.strictEqual(renamed.data.activeProfileName, 'Kênh Trung v2');
}

console.log('--- 5. Xoá profile synced không bị sống lại từ file synced ---');
{
  const afterDelete = service.deleteProfile({ name: 'SyncedTech' });
  assert.ok(!afterDelete.data.profiles.SyncedTech);

  const afterReload = new SpeechProfileService({ userDataPath: tempDir }).getProfiles();
  assert.ok(!afterReload.profiles.SyncedTech);
  assert.strictEqual(afterReload.resolveProfile?.(), undefined);
  assert.strictEqual(
    new SpeechProfileService({ userDataPath: tempDir }).resolveProfile({
      profileName: 'Kênh Trung v2',
    }).Voice1,
    'Fenrir',
  );
}

fs.rmSync(tempDir, { recursive: true, force: true });
console.log('✅ Unit Test SpeechProfileService hoàn tất!');
