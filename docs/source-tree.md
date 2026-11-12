daily-podcast-studio/
├── docs/
│   ├── architecture/
│   │   └── DAILYPODSTUDIO_WORKFLOW_AUDIT.md
│   ├── audits/
│   │   ├── mcp-native-architecture-audit.md
│   │   └── source-code-structure-audit.md
│   └── mcp-setup-guide.md
├── electron/
│   ├── mcp/
│   │   ├── dps-mcp-server.cjs               # MCP Server Adapter stdio (@modelcontextprotocol/sdk)
│   │   ├── local-mcp-bridge.cjs             # Local Loopback HTTP Bridge (Server & Client)
│   │   └── mock-workflow-runner.cjs         # In-memory Mock Workflow Runner cho test sandbox
│   ├── workflows/
│   │   ├── daily-podcast-pilot.bpmn         # BPMN Definition: Pilot sản xuất podcast chuẩn
│   │   └── podcast-pilot-e2e.bpmn           # BPMN Definition: Pilot tích hợp E2E
│   ├── ai-studio-host.cjs                   # Quản lý WebContentsView & CDP Automation cho AI Studio
│   ├── ai-studio-speech-adapter.cjs         # Speech API request/response adapter
│   ├── ai-studio-speech-domain.cjs          # Speech domain logic & chunk speech config
│   ├── atomic-file.cjs                      # I/O an toàn với file tạm & atomic rename (crash-safe)
│   ├── auth.cjs                             # Quản lý người dùng, Google OAuth token
│   ├── automation-execution-guard.cjs       # Runtime Lease Guard: Chống xung đột automation đa project
│   ├── bpmn-definition-service.cjs          # BPMN Moddle parser, task bindings, start form model
│   ├── bpmn-engine-adapter.cjs              # Adapter tích hợp thư viện bpmn-engine
│   ├── bpmn-task-adapter.cjs                # Adapter kết nối BPMN activities với Task Runner
│   ├── capcut-parser.cjs                    # Parser trích xuất và phân tích draft CapCut
│   ├── durable-execution-database.cjs       # SQLite connection, schema migration & WAL configuration
│   ├── durable-execution-recovery.cjs       # Phục hồi sau crash, đánh dấu interrupted & reconciliation
│   ├── durable-execution-store.cjs          # SQLite DAO: Transactions, instances, tasks, artifacts
│   ├── durable-task-runner.cjs              # Dispatcher tác vụ bền vững, retry & artifact verification
│   ├── firestore-sync.cjs                   # Quản lý Scenario Library cục bộ và đồng bộ Firestore
│   ├── gemini-service.cjs                   # Google Gemini API client cho tiền xử lý kịch bản
│   ├── main.cjs                             # Electron Main entry, Window mgmt, IPC & Bridge Routers
│   ├── power-controller.cjs                 # Power save blocker khi đang render/automation
│   ├── preload.cjs                          # Preload script & contextBridge API exposes
│   ├── project-file-service.cjs             # Quản lý filesystem & project context structure
│   ├── project-manager.cjs                  # Project metadata, recent list, open/create/close
│   ├── scenario-studio-host.cjs             # CDP Browser automation host cho Scenario Runner
│   ├── task-executor-registry.cjs           # Task Executor Registry interface & storage map
│   ├── task-executor.cjs                    # Base Task Executor abstraction & error classification
│   ├── task-executors.cjs                   # Built-in Executors: ScriptSplit, CapCut, Audio, Scenario
│   ├── text-chunker.cjs                     # Thuật toán phân đoạn kịch bản thông minh theo ngữ nghĩa
│   ├── wav-parser.cjs                       # Parser kiểm tra header, duration và format WAV audio
│   ├── window-state.cjs                     # Lưu và phục hồi kích thước/vị trí cửa sổ Electron
│   ├── workflow-engine-port.cjs             # Interface Port trừu tượng bọc quanh bpmn-engine
│   ├── workflow-manager.cjs                 # Orchestrator trung tâm: instances, designer, dashboard
│   └── workflow-pilot-task-mapper.cjs       # Mapper dữ liệu đầu vào/ra chuyên biệt cho Pilot workflow
├── scripts/
│   └── check-css-architecture.cjs           # Linter kiểm tra cấu trúc Design Tokens & CSS modules
├── src/
│   ├── bpmn/
│   │   ├── dailyPodcastModdle.ts            # Extension schema moddle định nghĩa thuộc tính BPMN DPS
│   │   └── dailyPodcastPropertiesProvider.ts# Custom Properties Panel controls cho Camunda/bpmn-js
│   ├── components/
│   │   ├── Base64ToWavModal.tsx             # Modal giải mã & xuất âm thanh Base64 sang WAV
│   │   ├── BrowserZoomControls.module.css   # Styles cụm điều khiển zoom trình duyệt nhúng
│   │   ├── Button.tsx                       # Shared UI Button primitive component
│   │   ├── ChunkPreparationSection.module.css
│   │   ├── ChunkPreparationSection.tsx      # Quản lý danh sách audio chunks kịch bản
│   │   ├── EmbeddedBrowserShell.module.css  # Shell container cho trình duyệt nhúng WebContentsView
│   │   ├── EmbeddedBrowserShell.tsx
│   │   ├── ProjectHub.module.css            # Màn hình Hub quản lý dự án (Recent, Open, Create)
│   │   ├── ProjectHub.tsx
│   │   ├── ScenarioBrowserHost.tsx          # React container host cho Scenario CDP View
│   │   ├── ScenarioPicker.module.css
│   │   ├── Sidebar.tsx                      # Thanh điều hướng sidebar ứng dụng
│   │   ├── StatusDot.tsx                    # Shared status indicator primitive
│   │   ├── StudioBrowserHost.tsx            # React container host cho AI Studio WebContentsView
│   │   ├── Titlebar.tsx                     # Thanh tiêu đề desktop chuẩn macOS/Windows
│   │   └── useEmbeddedBrowserController.ts  # Hook quản lý bounds, visibility & zoom của WebContentsView
│   ├── surfaces/
│   │   ├── ActivitySurface.tsx              # Surface lịch sử hoạt động tổng thể
│   │   ├── AiStudioSurface.module.css
│   │   ├── AiStudioSurface.tsx              # Surface tự động hóa chuyển văn bản thành giọng nói (TTS)
│   │   ├── BpmnDesignerSurface.module.css
│   │   ├── BpmnDesignerSurface.tsx          # Surface thiết kế quy trình BPMN Canvas tương tác
│   │   ├── CapCutSurface.tsx                # Surface biên tập phụ đề và trích xuất CapCut
│   │   ├── ProjectFilesSurface.module.css
│   │   ├── ProjectFilesSurface.tsx          # Surface duyệt cây thư mục & file artifacts của dự án
│   │   ├── ReviewSurface.tsx                # Surface duyệt và đối soát kịch bản podcast
│   │   ├── ScenarioRunnerSurface.module.css
│   │   ├── ScenarioRunnerSurface.tsx        # Surface chạy kịch bản tự động hóa & Scenario Library
│   │   ├── ScriptSurface.module.css
│   │   ├── ScriptSurface.tsx                # Surface soạn thảo, làm sạch và phân đoạn kịch bản
│   │   ├── SettingsSurface.tsx              # Surface cấu hình ứng dụng, Google Auth, Storage
│   │   ├── WorkflowSurface.module.css
│   │   └── WorkflowSurface.tsx              # Surface điều khiển Workflow Runtime & Dashboard
│   ├── App.tsx                              # Main React Root Component & View router
│   ├── bpmn-io-properties-panel.d.ts        # Type declarations cho thư viện bpmn-js properties panel
│   ├── main.tsx                             # Entry point React DOM render
│   ├── styles.css                           # Global Design Tokens, reset, typography & utilities
│   ├── tokens.css                           # CSS variables cho màu sắc, khoảng cách, font
│   ├── types.ts                             # Global TypeScript definitions cho toàn bộ Frontend & IPC
│   ├── vite-env.d.ts
│   └── workflow-utils.ts                    # Helper functions xử lý dữ liệu workflow trên Frontend
├── tests/
│   ├── fixtures/                            # (Trống - dùng cho mock runtime data)
│   └── unit/
│       ├── ai-studio-speech-domain.test.cjs # Unit test domain cấu hình speech
│       ├── automation-execution-guard.test.cjs # Unit test lease ownership & concurrency
│       ├── capcut-parser.test.cjs           # Unit test bóc tách dữ liệu CapCut
│       ├── durable-execution.test.cjs       # Unit test SQLite persistence & transaction rollback
│       ├── dynamic-start-form.test.cjs      # Unit test xây dựng dynamic form từ BPMN Moddle
│       ├── giai-doan-1.test.cjs             # Unit test tương thích backward
│       ├── manual-task-retry-reconciliation.test.cjs # Unit test retry an toàn & reconciliation
│       ├── mcp-agent-acceptance.test.cjs    # Acceptance test MCP Agent: Tools, ImageContent, Mock
│       ├── mcp-control-plane-control.test.cjs # Integration test MCP Workflow Control & Lifecycles
│       ├── mcp-control-plane-read-only.test.cjs # Integration test MCP Bridge & Read-only Tools
│       ├── podcast-pilot-e2e-workflow.test.cjs # Integration test quy trình BPMN E2E hoàn chỉnh
│       ├── runtime-input-resume.test.cjs    # Unit test tạm dừng và tiếp tục execution token
│       ├── scenario-library-compatibility.test.cjs # Unit test thư viện Scenario & Firestore sync
│       ├── speaker-order.test.cjs           # Unit test hoán vị người nói trong kịch bản
│       ├── task-executor.test.cjs           # Unit test registry, contract & error classification
│       ├── text-chunker.test.cjs            # Unit test thuật toán phân mảnh văn bản
│       ├── wav-parser.test.cjs              # Unit test parser file âm thanh WAV
│       ├── workflow-pilot-integration.test.cjs # Integration test Pilot task mapper & variable flow
│       └── workflow-runtime.test.cjs        # Unit test BPMN engine adapter & token routing
├── .gitignore
├── AGENTS.md
├── design.md
├── eslint.config.js
├── index.html
├── package.json
├── PLAN.md
├── README.md
├── tsconfig.json
└── vite.config.ts