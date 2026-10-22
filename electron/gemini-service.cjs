// electron/gemini-service.cjs
// Dịch vụ sinh kịch bản podcast tự động bằng Google Gemini API
// Kế thừa logic từ my-ytb-tool/public/tools/podcast-content-gen

const path = require('node:path');
const { writeAtomicJson, readJsonSafe } = require('./atomic-file.cjs');

class GeminiService {
  constructor(userDataPath) {
    this.settingsPath = path.join(userDataPath, 'gemini-settings.json');
    this.settings = readJsonSafe(this.settingsPath, {
      apiKey: '',
      model: 'gemini-2.5-flash'
    });
  }

  getSettings() {
    return this.settings;
  }

  saveSettings(newSettings) {
    this.settings = { ...this.settings, ...newSettings };
    writeAtomicJson(this.settingsPath, this.settings);
    return this.settings;
  }

  /**
   * Sinh kịch bản đàm thoại 2 người cho podcast dựa trên chủ đề
   * @param {string} topic - Chủ đề tập podcast
   * @param {string} channel - Kênh: 'cdp' (Trung), 'jdp' (Nhật), 'spd' (Tây Ban Nha)
   */
  async generatePodcastScript(topic, channel = 'cdp') {
    const apiKey = this.settings.apiKey;
    if (!apiKey) {
      throw new Error('Chưa cấu hình Gemini API Key. Vui lòng vào Cài đặt để nhập API Key.');
    }

    const model = this.settings.model || 'gemini-2.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    let systemPrompt = '';
    if (channel === 'cdp') {
      systemPrompt = `Bạn là biên kịch podcast chuyên nghiệp cho kênh "Chinese Daily Podcast" (CDP).
Nhiệm vụ: Viết một kịch bản hội thoại tự nhiên, hấp dẫn giữa 2 host:
- 李明 (Nam): Điềm tĩnh, phân tích sâu, giọng ấm áp.
- 王雨 (Nữ): Năng động, vui vẻ, thích đặt câu hỏi gợi mở.

Yêu cầu nghiêm ngặt:
1. Định dạng mỗi dòng thoại: "Tên: Lời thoại" (ví dụ: "李明: 大家好...", "王雨: 是的...")
2. 100% tiếng Trung giản thể tự nhiên, phù hợp người học tiếng Trung HSK 3-5.
3. Độ dài khoảng 800 - 1500 ký tự. Không thêm lời mở đầu hay giải thích ngoài kịch bản.`;
    } else if (channel === 'jdp') {
      systemPrompt = `Bạn là biên kịch podcast cho kênh "Japanese Daily Podcast" (JDP).
Hội thoại giữa 2 host:
- 春樹 (Nam): Điềm tĩnh, am hiểu văn hóa.
- 結衣 (Nữ): Năng động, thân thiện.
Định dạng mỗi dòng thoại: "春樹: ..." và "結衣: ...". 100% tiếng Nhật tự nhiên, N3-N2.`;
    } else {
      systemPrompt = `Bạn là biên kịch podcast cho kênh "Spanish Daily Podcast" (SPD).
Hội thoại giữa 2 host:
- Carlos (Nam)
- María (Nữ)
Định dạng mỗi dòng thoại: "Carlos: ..." và "María: ...". 100% tiếng Tây Ban Nha chuẩn.`;
    }

    const body = {
      contents: [
        {
          role: 'user',
          parts: [
            { text: `${systemPrompt}\n\nChủ đề tập podcast: "${topic}"\nHãy viết toàn bộ kịch bản hội thoại:` }
          ]
        }
      ]
    };

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Gemini API Error (HTTP ${response.status}): ${errText}`);
    }

    const data = await response.json();
    const candidate = data.candidates?.[0];
    const generatedText = candidate?.content?.parts?.[0]?.text || '';
    if (!generatedText) {
      throw new Error('Gemini không trả về nội dung kịch bản.');
    }

    return generatedText.trim();
  }

  /**
   * Tạo phiên âm Pinyin/Romaji cho kịch bản
   */
  async generatePhonetics(scriptText) {
    const apiKey = this.settings.apiKey;
    if (!apiKey) {
      throw new Error('Chưa cấu hình Gemini API Key. Vui lòng vào Cài đặt để nhập API Key.');
    }

    const model = this.settings.model || 'gemini-2.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const prompt = `You are a linguistics expert. Convert the following script to its phonetic representation (Pinyin with tone marks for Chinese, Romaji for Japanese).
IMPORTANT RULES:
1. Maintain the exact line-by-line structure.
2. If a line has a speaker name (e.g., "Name: Content"), KEEP the speaker name as is, followed by the phonetic content.
3. For Chinese: Use standard Pinyin with tone marks.
4. The output must have the SAME number of lines as the input.
5. DO NOT include the original text or any explanations. ONLY return the Phonetic version.

Input Script:
${scriptText}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Gemini Error (${response.status}): ${errText}`);
    }

    const data = await response.json();
    return (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
  }

  /**
   * Dịch kịch bản sang Tiếng Việt / Tiếng Anh
   */
  async translateScript(scriptText, targetLang = 'Tiếng Việt') {
    const apiKey = this.settings.apiKey;
    if (!apiKey) {
      throw new Error('Chưa cấu hình Gemini API Key. Vui lòng vào Cài đặt để nhập API Key.');
    }

    const model = this.settings.model || 'gemini-2.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const prompt = `You are a professional translator. Translate the following script to ${targetLang}.
IMPORTANT RULES:
1. Maintain the exact line-by-line structure.
2. If a line has a speaker name (e.g., "Name: Content"), KEEP the speaker name intact and only translate the content.
3. The output must have the SAME number of lines as the input.
4. DO NOT add explanations or extra text. ONLY return the translation.

Input Script:
${scriptText}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Gemini Error (${response.status}): ${errText}`);
    }

    const data = await response.json();
    return (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
  }
}

module.exports = { GeminiService };
