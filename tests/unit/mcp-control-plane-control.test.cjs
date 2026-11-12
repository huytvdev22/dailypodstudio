'use strict';

const assert = require('node:assert');
const { describe, it, beforeEach, afterEach } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  LocalMcpBridgeServer,
  LocalMcpBridgeClient,
} = require('../../electron/mcp/local-mcp-bridge.cjs');
const {
  DpsMcpServer,
  TOOL_DEFINITIONS,
} = require('../../electron/mcp/dps-mcp-server.cjs');

describe('Phase 7.2: Local MCP Control Plane (Workflow Control)', () => {
  let tempDir;
  let bridgeFilePath;
  let bridgeServer;
  let bridgeClient;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dps-mcp-control-test-'));
    bridgeFilePath = path.join(tempDir, 'mcp-bridge.json');
  });

  afterEach(async () => {
    if (bridgeServer) {
      await bridgeServer.stop();
      bridgeServer = null;
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_err) {
      // Safe cleanup
    }
  });

  it('1. Tool Discovery Phase 7.2: Khám phá đầy đủ 17 công cụ MCP', async () => {
    assert.strictEqual(TOOL_DEFINITIONS.length, 17);

    const controlToolNames = [
      'dps_project_open',
      'dps_workflow_start',
      'dps_workflow_cancel',
      'dps_workflow_complete_user_task',
      'dps_workflow_submit_runtime_input',
      'dps_workflow_retry_task',
      'dps_workflow_confirm_reconciliation',
    ];

    for (const name of controlToolNames) {
      const tool = TOOL_DEFINITIONS.find((t) => t.name === name);
      assert.ok(tool, `Thiếu tool điều khiển: ${name}`);
      assert.ok(tool.description.length > 10, 'Thiếu mô tả tiếng Việt');
      assert.strictEqual(tool.inputSchema.type, 'object');
    }
  });

  it('2. Project Control qua MCP: dps_project_open', async () => {
    const mockMethods = {
      openProject: async ({ projectFile }) => {
        if (!projectFile.endsWith('.podcast')) {
          throw new Error('Định dạng tệp dự án không hợp lệ.');
        }
        return {
          id: 'proj-opened-1',
          name: 'Tập Podcast Mới',
          projectFile,
          openedAt: new Date().toISOString(),
        };
      },
    };

    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods: mockMethods,
    });
    await bridgeServer.start();

    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    const mcpServer = new DpsMcpServer({ bridgeClient });

    const openRes = await mcpServer.handleCallTool('dps_project_open', {
      projectFile: '/path/to/my-podcast.podcast',
    });

    assert.strictEqual(openRes.isError, undefined);
    const data = JSON.parse(openRes.content[0].text);
    assert.strictEqual(data.id, 'proj-opened-1');
    assert.strictEqual(data.projectFile, '/path/to/my-podcast.podcast');
  });

  it('3. Workflow Start & Cancellation qua MCP: dps_workflow_start & dps_workflow_cancel', async () => {
    let activeWorkflowStatus = 'idle';

    const mockMethods = {
      startWorkflow: async ({ definitionId, variables }) => {
        activeWorkflowStatus = 'running';
        return {
          instanceId: 'wf-instance-456',
          definitionId,
          status: 'running',
          variables,
        };
      },
      cancelWorkflow: async ({ instanceId }) => {
        activeWorkflowStatus = 'cancelled';
        return {
          instanceId,
          status: 'cancelled',
          cancelledAt: new Date().toISOString(),
        };
      },
    };

    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods: mockMethods,
    });
    await bridgeServer.start();

    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    const mcpServer = new DpsMcpServer({ bridgeClient });

    // 3.1 Start workflow
    const startRes = await mcpServer.handleCallTool('dps_workflow_start', {
      definitionId: 'podcast-pilot-e2e',
      variables: { topic: 'AI Agent MCP Protocol' },
    });
    assert.strictEqual(startRes.isError, undefined);
    const startData = JSON.parse(startRes.content[0].text);
    assert.strictEqual(startData.instanceId, 'wf-instance-456');
    assert.strictEqual(activeWorkflowStatus, 'running');

    // 3.2 Cancel workflow
    const cancelRes = await mcpServer.handleCallTool('dps_workflow_cancel', {
      instanceId: 'wf-instance-456',
    });
    assert.strictEqual(cancelRes.isError, undefined);
    const cancelData = JSON.parse(cancelRes.content[0].text);
    assert.strictEqual(cancelData.status, 'cancelled');
    assert.strictEqual(activeWorkflowStatus, 'cancelled');
  });

  it('4. User Task Completion qua MCP: dps_workflow_complete_user_task', async () => {
    const userDecisions = [];

    const mockMethods = {
      completeUserTask: async ({
        instanceId,
        activityId,
        decision,
        variables,
        note,
      }) => {
        userDecisions.push({ activityId, decision, variables, note });
        return {
          instanceId,
          activityId,
          decision,
          status: decision === 'approve' ? 'approved' : 'rejected',
        };
      },
    };

    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods: mockMethods,
    });
    await bridgeServer.start();

    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    const mcpServer = new DpsMcpServer({ bridgeClient });

    // 4.1 Reject kịch bản
    const rejectRes = await mcpServer.handleCallTool(
      'dps_workflow_complete_user_task',
      {
        instanceId: 'wf-789',
        activityId: 'ReviewScript',
        decision: 'reject',
        variables: { feedback: 'Thêm ví dụ minh họa trực quan' },
        note: 'Cần sửa đổi theo ý kiến biên tập',
      },
    );
    assert.strictEqual(rejectRes.isError, undefined);
    const rejectData = JSON.parse(rejectRes.content[0].text);
    assert.strictEqual(rejectData.status, 'rejected');

    // 4.2 Cung cấp phản hồi điều chỉnh
    const feedbackRes = await mcpServer.handleCallTool(
      'dps_workflow_complete_user_task',
      {
        instanceId: 'wf-789',
        activityId: 'ProvideFeedback',
        decision: 'approve',
        variables: { feedback: 'Đã bổ sung ví dụ minh họa' },
      },
    );
    assert.strictEqual(feedbackRes.isError, undefined);

    // 4.3 Approve sau khi sửa
    const approveRes = await mcpServer.handleCallTool(
      'dps_workflow_complete_user_task',
      {
        instanceId: 'wf-789',
        activityId: 'ReviewScript',
        decision: 'approve',
        note: 'Kịch bản đã đạt tiêu chuẩn',
      },
    );
    assert.strictEqual(approveRes.isError, undefined);
    const approveData = JSON.parse(approveRes.content[0].text);
    assert.strictEqual(approveData.status, 'approved');

    assert.strictEqual(userDecisions.length, 3);
    assert.strictEqual(userDecisions[0].decision, 'reject');
    assert.strictEqual(userDecisions[2].decision, 'approve');
  });

  it('5. Runtime Input & Reconciliation qua MCP: submitRuntimeInput, retryTaskExecution & confirmTaskReconciliation', async () => {
    let taskRetried = false;
    let reconciled = false;

    const mockMethods = {
      submitRuntimeInput: async ({ instanceId, activityId, values }) => ({
        instanceId,
        activityId,
        submittedValues: values,
        status: 'resumed',
      }),
      retryTaskExecution: async ({
        instanceId,
        executionId,
        sideEffectReconciled,
      }) => {
        if (!sideEffectReconciled) {
          throw new Error(
            'Không được phép retry khi side effect bên ngoài chưa được đối soát (sideEffectReconciled = false).',
          );
        }
        taskRetried = true;
        return { instanceId, executionId, status: 'retried' };
      },
      confirmTaskReconciliation: async ({
        instanceId,
        executionId,
        note,
      }) => {
        reconciled = true;
        return {
          instanceId,
          executionId,
          status: 'reconciliation-confirmed',
          note,
        };
      },
    };

    bridgeServer = new LocalMcpBridgeServer({
      bridgeFilePath,
      methods: mockMethods,
    });
    await bridgeServer.start();

    bridgeClient = new LocalMcpBridgeClient({ bridgeFilePath });
    const mcpServer = new DpsMcpServer({ bridgeClient });

    // 5.1 Submit Runtime Input
    const inputRes = await mcpServer.handleCallTool(
      'dps_workflow_submit_runtime_input',
      {
        instanceId: 'wf-999',
        activityId: 'AskDuration',
        values: { duration: 15, style: 'casual' },
      },
    );
    assert.strictEqual(inputRes.isError, undefined);
    const inputData = JSON.parse(inputRes.content[0].text);
    assert.strictEqual(inputData.status, 'resumed');
    assert.strictEqual(inputData.submittedValues.duration, 15);

    // 5.2 Retry bị chặn nếu chưa đối soát side effect
    const failedRetryRes = await mcpServer.handleCallTool(
      'dps_workflow_retry_task',
      {
        instanceId: 'wf-999',
        executionId: 'exec-fail-1',
        sideEffectReconciled: false,
      },
    );
    assert.strictEqual(failedRetryRes.isError, true);
    assert.ok(
      failedRetryRes.content[0].text.includes(
        'chưa được đối soát',
      ),
    );

    // 5.3 Xác nhận đối soát (confirm reconciliation)
    const reconcileRes = await mcpServer.handleCallTool(
      'dps_workflow_confirm_reconciliation',
      {
        instanceId: 'wf-999',
        executionId: 'exec-fail-1',
        note: 'Đã kiểm tra Google AI Studio, không có phiên dở dang nào được tạo.',
      },
    );
    assert.strictEqual(reconcileRes.isError, undefined);
    const reconcileData = JSON.parse(reconcileRes.content[0].text);
    assert.strictEqual(reconcileData.status, 'reconciliation-confirmed');
    assert.strictEqual(reconciled, true);

    // 5.4 Retry thành công sau khi sideEffectReconciled = true
    const successRetryRes = await mcpServer.handleCallTool(
      'dps_workflow_retry_task',
      {
        instanceId: 'wf-999',
        executionId: 'exec-fail-1',
        sideEffectReconciled: true,
      },
    );
    assert.strictEqual(successRetryRes.isError, undefined);
    const retryData = JSON.parse(successRetryRes.content[0].text);
    assert.strictEqual(retryData.status, 'retried');
    assert.strictEqual(taskRetried, true);
  });
});
