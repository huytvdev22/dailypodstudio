'use strict';

/**
 * Pure domain logic for the two-speaker Google AI Studio speech workflow.
 *
 * This module deliberately has no Electron, Playwright, DOM, filesystem, or
 * network dependencies. The browser adapter consumes the execution plan
 * produced here.
 */

class SpeechDomainError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'SpeechDomainError';
    this.code = code;
    this.details = details;
  }
}

function normalizeRequiredText(value, fieldName) {
  const normalized = String(value ?? '').trim();
  if (!normalized) {
    throw new SpeechDomainError(
      'INVALID_SPEECH_PROFILE',
      `Profile thiếu trường bắt buộc "${fieldName}".`,
      { fieldName },
    );
  }
  return normalized;
}

function normalizeSpeechProfile(profile) {
  if (!profile || typeof profile !== 'object') {
    throw new SpeechDomainError(
      'INVALID_SPEECH_PROFILE',
      'Profile giọng đọc không hợp lệ.',
    );
  }

  const firstCharacter = Object.freeze({
    name: normalizeRequiredText(profile.InputValue1, 'InputValue1'),
    voice: normalizeRequiredText(profile.Voice1, 'Voice1'),
  });
  const secondCharacter = Object.freeze({
    name: normalizeRequiredText(profile.InputValue2, 'InputValue2'),
    voice: normalizeRequiredText(profile.Voice2, 'Voice2'),
  });

  if (
    firstCharacter.name.toLocaleLowerCase() ===
    secondCharacter.name.toLocaleLowerCase()
  ) {
    throw new SpeechDomainError(
      'DUPLICATE_PROFILE_SPEAKERS',
      'Hai nhân vật trong profile phải có tên khác nhau.',
      {
        firstCharacter: firstCharacter.name,
        secondCharacter: secondCharacter.name,
      },
    );
  }

  return Object.freeze({
    characters: Object.freeze([firstCharacter, secondCharacter]),
    scene: String(
      profile.scene ?? profile.sceneInstructions ?? '',
    ).trim(),
    sampleContext: String(
      profile.sampleContext ?? profile.styleInstructions ?? '',
    ).trim(),
  });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseDialogueLines(transcript) {
  const text = String(transcript ?? '');
  const lines = text.split(/\r?\n/u);

  return lines.map((line, index) => {
    const match = line.match(/^\s*([^:：\r\n]+?)\s*[:：]\s*(.*)$/u);
    if (!match) {
      return {
        lineNumber: index + 1,
        raw: line,
        speaker: null,
        content: null,
      };
    }

    return {
      lineNumber: index + 1,
      raw: line,
      speaker: match[1].trim(),
      content: match[2],
    };
  });
}

function findCharacterForSpeaker(rawSpeaker, characters) {
  const normalizedSpeaker = rawSpeaker.trim().toLocaleLowerCase();

  return characters.find(
    (character) =>
      character.name.toLocaleLowerCase() === normalizedSpeaker,
  );
}

function buildSpeechExecutionPlan(profile, transcript) {
  const normalizedProfile = normalizeSpeechProfile(profile);
  const originalTranscript = String(transcript ?? '').trim();

  if (!originalTranscript) {
    throw new SpeechDomainError(
      'EMPTY_SPEECH_TRANSCRIPT',
      'Nội dung chunk đang trống.',
    );
  }

  const parsedLines = parseDialogueLines(originalTranscript);
  const dialogueLines = parsedLines.filter((line) => line.speaker);

  if (dialogueLines.length === 0) {
    throw new SpeechDomainError(
      'NO_DIALOGUE_LINES',
      'Không tìm thấy dòng hội thoại theo định dạng "Tên nhân vật: nội dung".',
    );
  }

  const unknownSpeakers = [];
  const encounteredCharacters = [];

  for (const line of dialogueLines) {
    const character = findCharacterForSpeaker(
      line.speaker,
      normalizedProfile.characters,
    );

    if (!character) {
      unknownSpeakers.push({
        lineNumber: line.lineNumber,
        speaker: line.speaker,
      });
      continue;
    }

    if (!encounteredCharacters.includes(character)) {
      encounteredCharacters.push(character);
    }
  }

  if (unknownSpeakers.length > 0) {
    throw new SpeechDomainError(
      'UNKNOWN_TRANSCRIPT_SPEAKER',
      `Kịch bản chứa nhân vật không thuộc profile: ${unknownSpeakers
        .map((item) => `"${item.speaker}" ở dòng ${item.lineNumber}`)
        .join(', ')}.`,
      { unknownSpeakers },
    );
  }

  if (encounteredCharacters.length !== 2) {
    const missingCharacters = normalizedProfile.characters
      .filter(
        (character) => !encounteredCharacters.includes(character),
      )
      .map((character) => character.name);

    throw new SpeechDomainError(
      'MISSING_TRANSCRIPT_SPEAKER',
      `Chunk phải có đủ hai nhân vật. Đang thiếu: ${missingCharacters.join(
        ', ',
      )}.`,
      { missingCharacters },
    );
  }

  // Cố định Speaker 1 / Speaker 2 theo đúng thứ tự trong Profile (không đảo vai theo từng chunk)
  // để giữ nhất quán giọng đọc, Audio Profile và Director's Note xuyên suốt mọi chunk.
  const [speaker1Character, speaker2Character] = normalizedProfile.characters;
  const speaker1Lower = speaker1Character.name.toLocaleLowerCase();
  const combinedSpeakerPattern = new RegExp(
    `(^|\\n)(\\s*)(${escapeRegExp(speaker1Character.name)}|${escapeRegExp(speaker2Character.name)})\\s*[:：]`,
    'giu',
  );
  const normalizedTranscript = originalTranscript.replace(
    combinedSpeakerPattern,
    (_full, linePrefix, indent, matchedSpeaker) => {
      const slotLabel =
        matchedSpeaker.trim().toLocaleLowerCase() === speaker1Lower
          ? 'Speaker 1'
          : 'Speaker 2';
      return `${linePrefix}${indent}${slotLabel}:`;
    },
  );

  const hasSpeaker1 =
    /(^|\n)\s*Speaker 1\s*:/iu.test(normalizedTranscript);
  const hasSpeaker2 =
    /(^|\n)\s*Speaker 2\s*:/iu.test(normalizedTranscript);

  if (!hasSpeaker1 || !hasSpeaker2) {
    throw new SpeechDomainError(
      'NORMALIZED_TRANSCRIPT_INVALID',
      'Không thể chuẩn hóa đầy đủ nhãn Speaker 1 và Speaker 2.',
      { hasSpeaker1, hasSpeaker2 },
    );
  }

  return Object.freeze({
    scene: normalizedProfile.scene,
    sampleContext: normalizedProfile.sampleContext,
    originalTranscript,
    normalizedTranscript,
    speakerMap: Object.freeze({
      speaker1: Object.freeze({
        originalName: speaker1Character.name,
        voice: speaker1Character.voice,
      }),
      speaker2: Object.freeze({
        originalName: speaker2Character.name,
        voice: speaker2Character.voice,
      }),
    }),
  });
}

module.exports = {
  SpeechDomainError,
  buildSpeechExecutionPlan,
  normalizeSpeechProfile,
  parseDialogueLines,
};
