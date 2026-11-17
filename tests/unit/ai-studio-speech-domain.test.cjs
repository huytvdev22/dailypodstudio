'use strict';

const assert = require('node:assert');
const {
  SpeechDomainError,
  buildSpeechExecutionPlan,
  normalizeSpeechProfile,
  parseDialogueLines,
} = require('../../electron/ai-studio-speech-domain.cjs');

const chineseProfile = {
  InputValue1: '李明',
  Voice1: 'Umbriel',
  InputValue2: '王雨',
  Voice2: 'Callirrhoe',
  scene: 'A quiet podcast studio.',
  sampleContext: 'A friendly conversation for language learners.',
};

function assertDomainError(callback, expectedCode) {
  assert.throws(
    callback,
    (error) => {
      assert.ok(
        error instanceof SpeechDomainError,
        'Lỗi phải là SpeechDomainError.',
      );
      assert.strictEqual(error.code, expectedCode);
      return true;
    },
  );
}

console.log(
  '🧪 Bắt đầu Unit Test cho AI Studio Speech Domain...',
);

console.log('--- 1. Chuẩn hóa profile hai nhân vật cố định ---');
{
  const profile = normalizeSpeechProfile(chineseProfile);

  assert.deepStrictEqual(profile.characters, [
    {
      name: '李明',
      voice: 'Umbriel',
    },
    {
      name: '王雨',
      voice: 'Callirrhoe',
    },
  ]);
  assert.strictEqual(profile.scene, 'A quiet podcast studio.');
  assert.strictEqual(
    profile.sampleContext,
    'A friendly conversation for language learners.',
  );
}
console.log('✅ Profile được chuẩn hóa đúng.');

console.log(
  '--- 2. Speaker lưu đầu tiên trong profile nói trước ---',
);
{
  const transcript = [
    '李明: [laughs] 大家好！',
    '王雨: [gentle] 很高兴见到大家。',
  ].join('\n');
  const plan = buildSpeechExecutionPlan(
    chineseProfile,
    transcript,
  );

  assert.strictEqual(
    plan.speakerMap.speaker1.originalName,
    '李明',
  );
  assert.strictEqual(
    plan.speakerMap.speaker1.voice,
    'Umbriel',
  );
  assert.strictEqual(
    plan.speakerMap.speaker2.originalName,
    '王雨',
  );
  assert.strictEqual(
    plan.speakerMap.speaker2.voice,
    'Callirrhoe',
  );
  assert.strictEqual(
    plan.normalizedTranscript,
    [
      'Speaker 1: [laughs] 大家好！',
      'Speaker 2: [gentle] 很高兴见到大家。',
    ].join('\n'),
  );
}
console.log('✅ Mapping mặc định đúng.');

console.log(
  '--- 3. Giữ cố định Speaker 1/2 theo Profile khi nhân vật thứ hai nói trước ---',
);
{
  const transcript = [
    '王雨: [exhales heavily] 呼，李明(Lǐ Míng)，你看！',
    '李明: [laughs] 我看到了。',
    '王雨: [exaggerated] 真的很冷！',
    '李明: [gentle] 今天温度是有点低。',
  ].join('\n');
  const plan = buildSpeechExecutionPlan(
    chineseProfile,
    transcript,
  );

  assert.deepStrictEqual(plan.speakerMap, {
    speaker1: {
      originalName: '李明',
      voice: 'Umbriel',
    },
    speaker2: {
      originalName: '王雨',
      voice: 'Callirrhoe',
    },
  });
  assert.strictEqual(
    plan.normalizedTranscript,
    [
      'Speaker 2: [exhales heavily] 呼，李明(Lǐ Míng)，你看！',
      'Speaker 1: [laughs] 我看到了。',
      'Speaker 2: [exaggerated] 真的很冷！',
      'Speaker 1: [gentle] 今天温度是有点低。',
    ].join('\n'),
  );
}
console.log('✅ Speaker slot và Voice giữ cố định theo Profile.');

console.log(
  '--- 4. Hỗ trợ dấu hai chấm full-width trong hội thoại ---',
);
{
  const transcript = [
    '王雨：今天好累啊。',
    '李明：怎么了？',
  ].join('\n');
  const plan = buildSpeechExecutionPlan(
    chineseProfile,
    transcript,
  );

  assert.strictEqual(
    plan.normalizedTranscript,
    ['Speaker 2:今天好累啊。', 'Speaker 1:怎么了？'].join(
      '\n',
    ),
  );
}
console.log('✅ Dấu hai chấm full-width được chuẩn hóa.');

console.log('--- 5. Parse dòng hội thoại và dòng trống ---');
{
  const lines = parseDialogueLines(
    '李明: Xin chào\n\n王雨：Chào bạn',
  );

  assert.strictEqual(lines.length, 3);
  assert.strictEqual(lines[0].speaker, '李明');
  assert.strictEqual(lines[0].content, 'Xin chào');
  assert.strictEqual(lines[1].speaker, null);
  assert.strictEqual(lines[2].speaker, '王雨');
  assert.strictEqual(lines[2].content, 'Chào bạn');
}
console.log('✅ Parser giữ đúng số dòng và speaker.');

console.log(
  '--- 6. Báo lỗi khi chunk chỉ có một nhân vật ---',
);
assertDomainError(
  () =>
    buildSpeechExecutionPlan(
      chineseProfile,
      '李明: Đây là chunk chỉ có một người nói.',
    ),
  'MISSING_TRANSCRIPT_SPEAKER',
);
console.log('✅ Chunk thiếu Speaker bị từ chối.');

console.log(
  '--- 7. Báo lỗi khi xuất hiện nhân vật ngoài profile ---',
);
assertDomainError(
  () =>
    buildSpeechExecutionPlan(
      chineseProfile,
      [
        '李明: Xin chào.',
        '张伟: Tôi không thuộc profile.',
        '王雨: Chào bạn.',
      ].join('\n'),
    ),
  'UNKNOWN_TRANSCRIPT_SPEAKER',
);
console.log('✅ Speaker lạ bị từ chối.');

console.log('--- 8. Báo lỗi khi transcript trống ---');
assertDomainError(
  () => buildSpeechExecutionPlan(chineseProfile, '   '),
  'EMPTY_SPEECH_TRANSCRIPT',
);
console.log('✅ Transcript trống bị từ chối.');

console.log('--- 9. Báo lỗi khi profile thiếu Voice ---');
assertDomainError(
  () =>
    normalizeSpeechProfile({
      ...chineseProfile,
      Voice2: '',
    }),
  'INVALID_SPEECH_PROFILE',
);
console.log('✅ Profile thiếu Voice bị từ chối.');

console.log(
  '--- 10. Báo lỗi khi hai nhân vật trùng tên ---',
);
assertDomainError(
  () =>
    normalizeSpeechProfile({
      ...chineseProfile,
      InputValue2: '李明',
    }),
  'DUPLICATE_PROFILE_SPEAKERS',
);
console.log('✅ Profile trùng tên nhân vật bị từ chối.');

console.log(
  '🎉 TOÀN BỘ UNIT TEST AI STUDIO SPEECH DOMAIN ĐÃ VƯỢT QUA!',
);
