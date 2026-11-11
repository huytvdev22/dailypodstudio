'use strict';

const WORKFLOW_ENGINE_EVENTS = Object.freeze({
  ACTIVITY_STARTED: 'activity-started',
  ACTIVITY_WAITING: 'activity-waiting',
  ACTIVITY_COMPLETED: 'activity-completed',
  ACTIVITY_FAILED: 'activity-failed',
  PROCESS_COMPLETED: 'process-completed',
  PROCESS_FAILED: 'process-failed',
  PROCESS_STOPPED: 'process-stopped',
  STATE_CHANGED: 'state-changed',
});

const WORKFLOW_ENGINE_STATUSES = Object.freeze({
  IDLE: 'idle',
  RUNNING: 'running',
  WAITING: 'waiting',
  COMPLETED: 'completed',
  FAILED: 'failed',
  STOPPED: 'stopped',
});

class WorkflowEnginePortError extends Error {
  constructor(message, options = {}) {
    super(message, {
      cause: options.cause,
    });
    this.name = 'WorkflowEnginePortError';
    this.code =
      options.code || 'WORKFLOW_ENGINE_ERROR';
    this.details = options.details || null;
  }
}

class WorkflowEnginePort {
  async validateDefinition(_definition) {
    throw new WorkflowEnginePortError(
      'validateDefinition() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  async startInstance(_request) {
    throw new WorkflowEnginePortError(
      'startInstance() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  getExecutionState(_instanceId) {
    throw new WorkflowEnginePortError(
      'getExecutionState() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  getActiveActivities(_instanceId) {
    throw new WorkflowEnginePortError(
      'getActiveActivities() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  getWaitingActivities(_instanceId) {
    throw new WorkflowEnginePortError(
      'getWaitingActivities() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  async submitRuntimeInput(
    _instanceId,
    _request,
  ) {
    throw new WorkflowEnginePortError(
      'submitRuntimeInput() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  async signalActivity(_instanceId, _request) {
    throw new WorkflowEnginePortError(
      'signalActivity() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  async stopInstance(_instanceId) {
    throw new WorkflowEnginePortError(
      'stopInstance() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  async recoverInstance(_request) {
    throw new WorkflowEnginePortError(
      'recoverInstance() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  async resumeInstance(_instanceId) {
    throw new WorkflowEnginePortError(
      'resumeInstance() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  async exportState(_instanceId) {
    throw new WorkflowEnginePortError(
      'exportState() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }

  subscribe(_listener) {
    throw new WorkflowEnginePortError(
      'subscribe() chưa được triển khai.',
      {
        code: 'WORKFLOW_ENGINE_NOT_IMPLEMENTED',
      },
    );
  }
}

function normalizeEngineActivity(activity) {
  if (!activity || typeof activity !== 'object') {
    throw new WorkflowEnginePortError(
      'Workflow activity không hợp lệ.',
      {
        code: 'INVALID_WORKFLOW_ACTIVITY',
      },
    );
  }

  const activityId = String(
    activity.activityId || activity.id || '',
  ).trim();
  const executionId = String(
    activity.executionId || '',
  ).trim();

  if (!activityId) {
    throw new WorkflowEnginePortError(
      'Workflow activity thiếu activityId.',
      {
        code: 'INVALID_WORKFLOW_ACTIVITY',
      },
    );
  }

  return Object.freeze({
    activityId,
    executionId: executionId || null,
    type: String(activity.type || '').trim() || null,
    name: String(activity.name || '').trim() || activityId,
    state: String(activity.state || '').trim() || null,
    taskType:
      String(activity.taskType || '').trim() || null,
    metadata: Object.freeze({
      ...(activity.metadata || {}),
    }),
  });
}

function normalizeEngineState(state) {
  if (!state || typeof state !== 'object') {
    throw new WorkflowEnginePortError(
      'Workflow engine state không hợp lệ.',
      {
        code: 'INVALID_WORKFLOW_ENGINE_STATE',
      },
    );
  }

  return Object.freeze({
    instanceId: String(state.instanceId || '').trim(),
    status:
      String(state.status || '').trim() ||
      WORKFLOW_ENGINE_STATUSES.IDLE,
    activeActivities: Object.freeze(
      (state.activeActivities || []).map(
        normalizeEngineActivity,
      ),
    ),
    waitingActivities: Object.freeze(
      (state.waitingActivities || []).map(
        normalizeEngineActivity,
      ),
    ),
    variables: Object.freeze({
      ...(state.variables || {}),
    }),
    output:
      state.output &&
      typeof state.output === 'object'
        ? Object.freeze({ ...state.output })
        : null,
    error:
      state.error &&
      typeof state.error === 'object'
        ? Object.freeze({ ...state.error })
        : null,
  });
}

module.exports = {
  WORKFLOW_ENGINE_EVENTS,
  WORKFLOW_ENGINE_STATUSES,
  WorkflowEnginePort,
  WorkflowEnginePortError,
  normalizeEngineActivity,
  normalizeEngineState,
};
