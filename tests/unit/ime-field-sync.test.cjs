// tests/unit/ime-field-sync.test.cjs
// Kiểm chứng logic đồng bộ IME (Telex/VNI/EVKey) cho các ô nhập liệu trên Flow Canvas
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function run() {
  const modUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/imeFieldSync.ts'),
  ).href;
  const {
    createImeSyncState,
    recordLocalCommit,
    reconcileExternalValue,
    sanitizeExtractFieldKey,
  } = await import(modUrl);

  console.log('🧪 Bắt đầu Unit Test cho IME Field Sync...');

  // 1. Đang composing tiếng Việt (Telex/VNI): không bị giá trị cũ ghi đè
  {
    const state = createImeSyncState('Xin');
    // Giá trị ngoài không đổi khi đang composing -> không sync
    const sameRes = reconcileExternalValue(state, 'Xin', true);
    assert.strictEqual(sameRes.shouldSyncLocal, false);

    // Giả lập kết thúc composition với chuỗi có dấu hoàn chỉnh
    recordLocalCommit(state, 'Xin chào');
    const afterCommit = reconcileExternalValue(state, 'Xin', true);
    assert.strictEqual(
      afterCommit.shouldSyncLocal,
      false,
      'Khi đang composing không được ghi đè localValue',
    );
  }

  // 2. Kết thúc composition + echo trễ từ StoreUpdater
  {
    const state = createImeSyncState('');
    recordLocalCommit(state, 'Tiếng Việt');
    // Echo đúng chuỗi vừa commit về từ StoreUpdater -> nuốt echo, không ghi đè
    const echoRes = reconcileExternalValue(state, 'Tiếng Việt', false);
    assert.strictEqual(echoRes.shouldSyncLocal, false);
    assert.strictEqual(state.pendingCommits.length, 0);
  }

  // 3. EVKey gõ nhanh ("a" -> "" -> "â"): phản hồi trễ/gộp batch từ StoreUpdater không ghi đè ngược "â"
  {
    const state = createImeSyncState('');
    recordLocalCommit(state, 'a');
    recordLocalCommit(state, '');
    recordLocalCommit(state, 'â');

    // StoreUpdater phát về "a" trước -> khớp index 0 -> cắt bỏ, giữ nguyên "â"
    const r1 = reconcileExternalValue(state, 'a', false);
    assert.strictEqual(r1.shouldSyncLocal, false);
    assert.deepStrictEqual(state.pendingCommits, ['', 'â']);

    // StoreUpdater gộp batch bỏ qua "" và phát thẳng "â" -> khớp index 1 -> cắt hết
    const r2 = reconcileExternalValue(state, 'â', false);
    assert.strictEqual(r2.shouldSyncLocal, false);
    assert.strictEqual(state.pendingCommits.length, 0);
  }

  // 4. Thay đổi từ bên ngoài (Inspector / Undo / MCP): cập nhật ngược vào card ngay lập tức
  {
    const state = createImeSyncState('Nội dung cũ');
    recordLocalCommit(state, 'Nội dung trên card');
    const extRes = reconcileExternalValue(
      state,
      'Nội dung sửa từ Inspector',
      false,
    );
    assert.strictEqual(extRes.shouldSyncLocal, true);
    assert.strictEqual(extRes.nextLocalValue, 'Nội dung sửa từ Inspector');
    assert.strictEqual(
      state.pendingCommits.length,
      0,
      'Thay đổi từ nguồn ngoài phải xóa pendingCommits cũ',
    );
  }

  // 5. Thay đổi từ bên ngoài đúng lúc đang composing: không cắt ngang phiên gõ
  {
    const state = createImeSyncState('ban đầu');
    const extWhileComposing = reconcileExternalValue(
      state,
      'cập nhật từ MCP',
      true,
    );
    assert.strictEqual(
      extWhileComposing.shouldSyncLocal,
      false,
      'Không được phá phiên gõ tiếng Việt đang dang dở khi có cập nhật từ ngoài',
    );
  }

  // 6. Chuẩn hóa key của flow.json-extract khi onBlur (giữ dấu tiếng Việt, thay khoảng trắng)
  {
    assert.strictEqual(
      sanitizeExtractFieldKey('tiêu đề bài viết'),
      'tiêu_đề_bài_viết',
    );
    assert.strictEqual(
      sanitizeExtractFieldKey('part_1   prompt\t2'),
      'part_1_prompt_2',
    );
  }

  console.log('✅ Tất cả Unit Test cho IME Field Sync đã PASS!');
}

run().catch((err) => {
  console.error('❌ Unit Test IME Field Sync thất bại:', err);
  process.exit(1);
});
