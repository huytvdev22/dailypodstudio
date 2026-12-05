// tests/unit/canvas-wheel-behavior.test.cjs
// Kiểm chứng hành vi phân tách pan/zoom canvas vs cuộn nội bộ trong Flow block
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function run() {
  const modUrl = pathToFileURL(
    path.resolve(__dirname, '../../src/utils/canvasWheelBehavior.ts'),
  ).href;
  const {
    canElementConsumeWheel,
    shouldStopWheelPropagationToCanvas,
  } = await import(modUrl);

  console.log('🧪 Bắt đầu Unit Test cho Canvas Wheel Behavior...');

  // 1. Vùng thường không tràn -> không nuốt wheel (để React Flow pan canvas)
  assert.strictEqual(
    canElementConsumeWheel(
      {
        tagName: 'DIV',
        overflowY: 'visible',
        overflowX: 'visible',
        scrollHeight: 120,
        clientHeight: 120,
        scrollWidth: 240,
        clientWidth: 240,
      },
      0,
      24,
    ),
    false,
    'Container không cuộn được phải nhường wheel cho canvas pan',
  );

  // 2. Bảng/box có overflow: auto nhưng nội dung ngắn hơn max-height (không tràn) -> không nuốt wheel
  assert.strictEqual(
    canElementConsumeWheel(
      {
        tagName: 'DIV',
        overflowY: 'auto',
        overflowX: 'auto',
        scrollHeight: 140,
        clientHeight: 140,
        scrollWidth: 260,
        clientWidth: 260,
      },
      10,
      20,
    ),
    false,
    'Hộp overflow:auto nhưng không tràn nội dung không được chặn pan canvas',
  );

  // 3. Hộp tràn dọc: vuốt dọc thì nuốt wheel, vuốt ngang thì vẫn cho canvas pan ngang
  const tallBox = {
    tagName: 'DIV',
    overflowY: 'auto',
    overflowX: 'hidden',
    scrollHeight: 420,
    clientHeight: 180,
    scrollWidth: 260,
    clientWidth: 260,
  };
  assert.strictEqual(
    canElementConsumeWheel(tallBox, 2, 30),
    true,
    'Hộp tràn dọc phải tiêu thụ sự kiện cuộn dọc',
  );
  assert.strictEqual(
    canElementConsumeWheel(tallBox, 30, 2),
    false,
    'Hộp chỉ tràn dọc không được chặn thao tác vuốt ngang để pan canvas',
  );

  // 4. Hộp tràn ngang: vuốt ngang thì nuốt wheel
  assert.strictEqual(
    canElementConsumeWheel(
      {
        tagName: 'DIV',
        overflowY: 'hidden',
        overflowX: 'auto',
        scrollHeight: 120,
        clientHeight: 120,
        scrollWidth: 480,
        clientWidth: 260,
      },
      25,
      0,
    ),
    true,
  );

  // 5. INPUT / SELECT một dòng không bao giờ bị coi là vùng cuộn dọc/ngang
  assert.strictEqual(
    canElementConsumeWheel(
      {
        tagName: 'INPUT',
        overflowY: 'auto',
        overflowX: 'auto',
        scrollHeight: 40,
        clientHeight: 28,
        scrollWidth: 400,
        clientWidth: 160,
      },
      0,
      20,
    ),
    false,
  );

  // 6. TEXTAREA nhiều dòng chỉ chặn khi thực sự tràn dọc
  assert.strictEqual(
    canElementConsumeWheel(
      {
        tagName: 'TEXTAREA',
        overflowY: 'visible',
        overflowX: 'visible',
        scrollHeight: 160,
        clientHeight: 72,
        scrollWidth: 200,
        clientWidth: 200,
      },
      0,
      16,
    ),
    true,
  );

  // 7. Popover đang mở (hasPopoverLock) luôn giữ wheel pan thường
  assert.strictEqual(
    canElementConsumeWheel(
      {
        tagName: 'DIV',
        overflowY: 'visible',
        overflowX: 'visible',
        scrollHeight: 80,
        clientHeight: 80,
        scrollWidth: 180,
        clientWidth: 180,
        hasPopoverLock: true,
      },
      0,
      12,
    ),
    true,
  );

  // 8. Kiểm tra tích hợp shouldStopWheelPropagationToCanvas với DOM giả lập
  class FakeNode {}
  class FakeElement extends FakeNode {
    constructor({
      tagName = 'DIV',
      overflowY = 'visible',
      overflowX = 'visible',
      scrollHeight = 100,
      clientHeight = 100,
      scrollWidth = 100,
      clientWidth = 100,
      dataset = {},
      parentElement = null,
    } = {}) {
      super();
      this.tagName = tagName;
      this._style = { overflowY, overflowX };
      this.scrollHeight = scrollHeight;
      this.clientHeight = clientHeight;
      this.scrollWidth = scrollWidth;
      this.clientWidth = clientWidth;
      this.dataset = dataset;
      this.parentElement = parentElement;
    }
  }
  class FakeHTMLElement extends FakeElement {}

  const prevGlobals = {
    Node: global.Node,
    Element: global.Element,
    HTMLElement: global.HTMLElement,
    window: global.window,
  };

  try {
    global.Node = FakeNode;
    global.Element = FakeElement;
    global.HTMLElement = FakeHTMLElement;
    global.window = {
      getComputedStyle: (el) => el._style || { overflowY: 'visible', overflowX: 'visible' },
    };

    const blockRoot = new FakeHTMLElement({ tagName: 'DIV' });
    const scrollableBody = new FakeHTMLElement({
      tagName: 'DIV',
      overflowY: 'auto',
      scrollHeight: 400,
      clientHeight: 180,
      parentElement: blockRoot,
    });
    const innerCell = new FakeHTMLElement({
      tagName: 'TD',
      parentElement: scrollableBody,
    });
    const popoverBox = new FakeHTMLElement({
      tagName: 'DIV',
      dataset: { flowWheelLock: 'true' },
      parentElement: blockRoot,
    });
    const nonScrollText = new FakeHTMLElement({
      tagName: 'SPAN',
      parentElement: blockRoot,
    });

    // Pinch-to-zoom (ctrlKey=true) trên vùng cuộn hay popover đều KHÔNG được chặn
    assert.strictEqual(
      shouldStopWheelPropagationToCanvas(
        { ctrlKey: true, metaKey: false, deltaX: 0, deltaY: -12, target: innerCell },
        blockRoot,
      ),
      false,
      'Pinch-to-zoom (ctrlKey) trên vùng tràn dọc vẫn phải tới React Flow',
    );
    assert.strictEqual(
      shouldStopWheelPropagationToCanvas(
        { ctrlKey: true, metaKey: false, deltaX: 0, deltaY: 10, target: popoverBox },
        blockRoot,
      ),
      false,
      'Pinch-to-zoom (ctrlKey) trên popover đang mở vẫn phải tới React Flow',
    );

    // Pan thường trên vùng không cuộn -> thả cho React Flow pan
    assert.strictEqual(
      shouldStopWheelPropagationToCanvas(
        { ctrlKey: false, metaKey: false, deltaX: 12, deltaY: -18, target: nonScrollText },
        blockRoot,
      ),
      false,
      'Con trỏ ở vùng không cuộn của block phải cho phép pan canvas',
    );

    // Pan dọc trên ô con nằm trong hộp cuộn dài -> chặn để cuộn hộp
    assert.strictEqual(
      shouldStopWheelPropagationToCanvas(
        { ctrlKey: false, metaKey: false, deltaX: 0, deltaY: 20, target: innerCell },
        blockRoot,
      ),
      true,
      'Con trỏ trong hộp tràn dọc phải cuộn hộp thay vì pan canvas',
    );
  } finally {
    global.Node = prevGlobals.Node;
    global.Element = prevGlobals.Element;
    global.HTMLElement = prevGlobals.HTMLElement;
    global.window = prevGlobals.window;
  }

  console.log('✅ Tất cả Unit Test cho Canvas Wheel Behavior đã PASS!');
}

run().catch((err) => {
  console.error('❌ Test thất bại:', err);
  process.exit(1);
});
