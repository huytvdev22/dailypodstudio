// tests/unit/toast-helpers.test.cjs
// Kiểm chứng logic suy luận variant, thời gian hiển thị, gộp trùng và giới hạn hàng đợi Toast
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function run() {
  const modUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/toastHelpers.ts'),
  ).href;
  const {
    DEFAULT_TOAST_DURATION_MS,
    MAX_VISIBLE_TOASTS,
    inferToastVariant,
    resolveToastDuration,
    upsertToastRecord,
  } = await import(modUrl);

  console.log('🧪 Bắt đầu Unit Test cho Toast Helpers...');

  // 1. Kiểm tra inferToastVariant
  assert.strictEqual(
    inferToastVariant('Đã lưu Flow "Kênh A" (rev 3).'),
    'success',
  );
  assert.strictEqual(
    inferToastVariant('Đồng bộ Firestore thành công!'),
    'success',
  );
  assert.strictEqual(
    inferToastVariant('Gateway sẵn sàng tại http://127.0.0.1:17841'),
    'success',
  );
  assert.strictEqual(
    inferToastVariant('Đồng bộ xong với 2 cảnh báo'),
    'warning',
  );
  assert.strictEqual(
    inferToastVariant('Vui lòng kết nối tài khoản Google trước'),
    'warning',
  );
  assert.strictEqual(
    inferToastVariant('Chưa có lượt chạy trước đó để chạy lại block này.'),
    'warning',
  );
  assert.strictEqual(
    inferToastVariant('Không thể sao chép tự động, vui lòng copy thủ công: {{topic}}'),
    'warning',
  );
  assert.strictEqual(
    inferToastVariant('Lỗi đồng bộ: Network timeout'),
    'error',
  );
  assert.strictEqual(
    inferToastVariant('Không kết nối được Gateway: ECONNREFUSED'),
    'error',
  );
  assert.strictEqual(
    inferToastVariant('AI vừa cập nhật: Cập nhật Flow dự án'),
    'info',
  );

  // 2. Kiểm tra resolveToastDuration
  assert.deepStrictEqual(resolveToastDuration('info'), {
    durationMs: DEFAULT_TOAST_DURATION_MS.info,
    persistent: false,
  });
  assert.deepStrictEqual(resolveToastDuration('error'), {
    durationMs: DEFAULT_TOAST_DURATION_MS.error,
    persistent: false,
  });
  assert.deepStrictEqual(
    resolveToastDuration('warning', { persistent: true }),
    { durationMs: 0, persistent: true },
  );
  assert.deepStrictEqual(
    resolveToastDuration('success', { durationMs: 5200 }),
    { durationMs: 5200, persistent: false },
  );

  // 3. Kiểm tra upsertToastRecord: gộp trùng lặp & giới hạn MAX_VISIBLE_TOASTS
  let queue = [];
  const first = upsertToastRecord(queue, {
    id: 't1',
    message: 'Đã sao chép nội dung.',
    variant: 'success',
    durationMs: 3500,
    persistent: false,
    now: 1000,
  });
  queue = first.nextToasts;
  assert.strictEqual(queue.length, 1);
  assert.strictEqual(first.isDuplicate, false);
  assert.strictEqual(queue[0].repeatCount, 1);

  // Gửi lại đúng thông điệp + variant -> gộp thành repeatCount = 2
  const dup = upsertToastRecord(queue, {
    id: 't2',
    message: 'Đã sao chép nội dung.',
    variant: 'success',
    durationMs: 3500,
    persistent: false,
    now: 1500,
  });
  queue = dup.nextToasts;
  assert.strictEqual(queue.length, 1);
  assert.strictEqual(dup.isDuplicate, true);
  assert.strictEqual(dup.activeId, 't1');
  assert.strictEqual(queue[0].repeatCount, 2);

  // Toast đang closing không được gộp trùng
  queue[0] = { ...queue[0], closing: true };
  const afterClosing = upsertToastRecord(queue, {
    id: 't3',
    message: 'Đã sao chép nội dung.',
    variant: 'success',
    durationMs: 3500,
    persistent: false,
    now: 2000,
  });
  assert.strictEqual(afterClosing.isDuplicate, false);
  assert.strictEqual(afterClosing.nextToasts.length, 2);

  // Đẩy vượt quá MAX_VISIBLE_TOASTS -> tự động loại toast cũ nhất không closing
  let capQueue = [];
  for (let i = 1; i <= MAX_VISIBLE_TOASTS + 2; i += 1) {
    const res = upsertToastRecord(capQueue, {
      id: `cap-${i}`,
      message: `Thông báo #${i}`,
      variant: 'info',
      durationMs: 3500,
      persistent: false,
      now: 1000 + i,
    });
    capQueue = res.nextToasts;
    if (i > MAX_VISIBLE_TOASTS) {
      assert.strictEqual(res.evictedIds.length, 1);
    }
  }
  assert.strictEqual(capQueue.length, MAX_VISIBLE_TOASTS);
  assert.strictEqual(capQueue[0].id, 'cap-3');
  assert.strictEqual(capQueue[MAX_VISIBLE_TOASTS - 1].id, `cap-${MAX_VISIBLE_TOASTS + 2}`);

  // 4. Kiểm tra upsertToastRecord lưu & giữ action khi tạo mới và khi gộp trùng
  const actionFn = () => {};
  const withAction = upsertToastRecord([], {
    id: 'act-1',
    message: 'Có bản cập nhật mới v1.5.0',
    variant: 'info',
    durationMs: 8000,
    persistent: false,
    now: 3000,
    action: { label: 'Mở Cài đặt', onClick: actionFn },
  });
  assert.strictEqual(withAction.nextToasts.length, 1);
  assert.strictEqual(withAction.nextToasts[0].action?.label, 'Mở Cài đặt');
  assert.strictEqual(withAction.nextToasts[0].action?.onClick, actionFn);

  const mergedWithoutAction = upsertToastRecord(withAction.nextToasts, {
    id: 'act-2',
    message: 'Có bản cập nhật mới v1.5.0',
    variant: 'info',
    durationMs: 8000,
    persistent: false,
    now: 3500,
  });
  assert.strictEqual(mergedWithoutAction.isDuplicate, true);
  assert.strictEqual(mergedWithoutAction.nextToasts[0].action?.label, 'Mở Cài đặt');
  assert.strictEqual(mergedWithoutAction.nextToasts[0].action?.onClick, actionFn);

  console.log('✅ Toast Helpers: Tất cả test case đều đạt.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
