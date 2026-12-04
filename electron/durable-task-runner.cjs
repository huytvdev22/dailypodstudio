'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const {
  TASK_ERROR_CATEGORIES,
  TaskExecutionError,
  classifyTaskExecutionError,
  normalizeProjectContext,
} = require('./task-executors/index.cjs');
const {
  ARTIFACT_STATUSES,
  TASK_EXECUTION_STATUSES,
  createId,
} = require('./durable-execution-store.cjs');
const {
  sanitizeProgressForPersistence,
} = require('./durable-payload-sanitizer.cjs');

const DUPLICATE_BLOCKING_STATUSES = new Set([
  TASK_EXECUTION_STATUSES.PENDING,
  TASK_EXECUTION_STATUSES.RUNNING,
  TASK_EXECUTION_STATUSES.INTERRUPTED,
  TASK_EXECUTION_STATUSES.NEEDS_RECONCILIATION,
]);

function getArtifactCandidates(output) {
  const candidates = [];
  const visited = new Set();

  function visit(value, key = '') {
    if (
      value === null ||
      value === undefined ||
      typeof value !== 'object'
    ) {
      return;
    }

    if (visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, key));
      return;
    }

    const filePath = String(
      value.filePath ||
        value.path ||
        value.resolvedPath ||
        value.chunkFilePath ||
        '',
    ).trim();
    const relativePath = String(
      value.relativePath ||
        value.chunkRelativePath ||
        '',
    ).trim();

    if (filePath) {
      candidates.push({
        artifactId:
          String(value.artifactId || '').trim() ||
          createId('artifact'),
        artifactType: String(
          value.kind ||
            value.mediaType ||
            value.artifactType ||
            key ||
            'file',
        ),
        version: Math.max(
          1,
          Number(value.version) || 1,
        ),
        filePath,
        relativePath: relativePath || null,
        metadata: {
          outputKey: key || null,
        },
      });
      return;
    }

    for (const [nestedKey, nestedValue] of Object.entries(
      value,
    )) {
      visit(nestedValue, nestedKey);
    }
  }

  visit(output);
  return candidates;
}

function calculateFileChecksum(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

class DurableTaskRunner {
  constructor({
    registry,
    store,
    logger = console,
  }) {
    if (!registry || !store) {
      throw new Error(
        'DurableTaskRunner cần TaskExecutorRegistry và DurableExecutionStore.',
      );
    }

    this.registry = registry;
    this.store = store;
    this.logger = logger;
    this.inFlightIdempotencyKeys = new Set();
  }

  async execute({
    executionId,
    idempotencyKey,
    taskType,
    projectContext,
    input = {},
    processInstanceId = null,
    activityId = null,
    attempt = 1,
    signal,
    reportProgress,
  }) {
    const normalizedExecutionId = String(
      executionId || '',
    ).trim();
    const normalizedIdempotencyKey = String(
      idempotencyKey || normalizedExecutionId,
    ).trim();
    const normalizedTaskType = String(
      taskType || '',
    ).trim();
    const normalizedProjectContext =
      normalizeProjectContext(projectContext);

    if (
      !normalizedExecutionId ||
      !normalizedIdempotencyKey ||
      !normalizedTaskType
    ) {
      throw new TaskExecutionError({
        message:
          'Durable execution cần executionId, idempotencyKey và taskType.',
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'INVALID_DURABLE_EXECUTION_REQUEST',
        taskType: normalizedTaskType,
        executionId: normalizedExecutionId,
      });
    }

    if (
      this.inFlightIdempotencyKeys.has(
        normalizedIdempotencyKey,
      )
    ) {
      throw new TaskExecutionError({
        message:
          `Task với idempotency key "${normalizedIdempotencyKey}" đang được thực thi.`,
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'DUPLICATE_TASK_DISPATCH',
        taskType: normalizedTaskType,
        executionId: normalizedExecutionId,
      });
    }

    const existingByExecution =
      this.store.getTaskExecution(normalizedExecutionId);
    const existingByIdempotency =
      this.store.getTaskExecutionByIdempotencyKey(
        normalizedIdempotencyKey,
      );
    const existing =
      existingByExecution || existingByIdempotency;

    if (existing) {
      return this.resolveExistingExecution({
        existing,
        executionId: normalizedExecutionId,
        idempotencyKey: normalizedIdempotencyKey,
        taskType: normalizedTaskType,
        projectContext: normalizedProjectContext,
      });
    }

    this.inFlightIdempotencyKeys.add(
      normalizedIdempotencyKey,
    );
    const bufferedProgressEvents = [];
    const bufferProgressEvent = (progress) => {
      /*
       * Progress có thể phát với tần suất cao. Gom vào bộ nhớ và flush cùng
       * terminal transaction thay vì mở transaction DB cho từng tick nhỏ.
       * Giữ tối đa 100 bản ghi gần nhất và flush cùng terminal transaction.
       * Nếu process crash, trạng thái durable vẫn là running và startup
       * recovery sẽ chuyển sang needs-reconciliation; mất progress trung gian
       * không làm thay đổi quyết định idempotency hay trạng thái side effect.
       */
      bufferedProgressEvents.push({
        occurredAt: new Date().toISOString(),
        metadata: sanitizeProgressForPersistence(progress || {}),
      });

      if (bufferedProgressEvents.length > 100) {
        bufferedProgressEvents.shift();
      }
    };
    const flushBufferedProgressEvents = () => {
      for (const progressEvent of bufferedProgressEvents) {
        this.store.appendExecutionEvent({
          executionId: normalizedExecutionId,
          eventType: 'task-progress',
          occurredAt: progressEvent.occurredAt,
          metadata: progressEvent.metadata,
        });
      }
      bufferedProgressEvents.length = 0;
    };

    try {
      this.store.transaction(() => {
        this.store.createTaskExecution({
          executionId: normalizedExecutionId,
          processInstanceId,
          taskType: normalizedTaskType,
          activityId,
          projectContext: normalizedProjectContext,
          input,
          attempt,
          idempotencyKey: normalizedIdempotencyKey,
        });
        this.store.appendExecutionEvent({
          executionId: normalizedExecutionId,
          eventType: 'task-created',
          metadata: {
            taskType: normalizedTaskType,
            attempt,
          },
        });
        this.store.markTaskRunning(
          normalizedExecutionId,
        );
        this.store.appendExecutionEvent({
          executionId: normalizedExecutionId,
          eventType: 'task-dispatched',
          metadata: {
            idempotencyKey:
              normalizedIdempotencyKey,
          },
        });
      });

      const result = await this.registry.execute(
        normalizedTaskType,
        {
          executionId: normalizedExecutionId,
          processInstanceId: processInstanceId || null,
          activityId: activityId || null,
          projectContext: normalizedProjectContext,
          input,
          signal,
          reportProgress: (progress) => {
            bufferProgressEvent(progress);
            reportProgress?.(progress);
          },
        },
      );

      const artifacts = this.commitArtifacts({
        executionId: normalizedExecutionId,
        projectContext: normalizedProjectContext,
        output: result.output,
      });

      this.store.transaction(() => {
        flushBufferedProgressEvents();
        this.store.markTaskCompleted(
          normalizedExecutionId,
          result.output,
        );
        this.store.appendExecutionEvent({
          executionId: normalizedExecutionId,
          eventType: 'task-completed',
          metadata: {
            artifactIds: artifacts.map(
              (artifact) => artifact.artifactId,
            ),
          },
        });
      });

      return {
        ...result,
        durable: {
          reused: false,
          idempotencyKey:
            normalizedIdempotencyKey,
          status:
            TASK_EXECUTION_STATUSES.COMPLETED,
          artifacts,
        },
      };
    } catch (error) {
      const classifiedError =
        classifyTaskExecutionError(error, {
          taskType: normalizedTaskType,
          executionId: normalizedExecutionId,
        });
      const currentExecution =
        this.store.getTaskExecution(
          normalizedExecutionId,
        );

      if (currentExecution) {
        this.store.transaction(() => {
          flushBufferedProgressEvents();
          if (
            classifiedError.category ===
            TASK_ERROR_CATEGORIES.CANCELLATION
          ) {
            this.store.markTaskCancelled(
              normalizedExecutionId,
              classifiedError,
            );
            this.store.appendExecutionEvent({
              executionId: normalizedExecutionId,
              eventType: 'task-cancelled',
              metadata: {
                code: classifiedError.code,
              },
            });
          } else {
            this.store.markTaskFailed(
              normalizedExecutionId,
              classifiedError,
            );
            this.store.appendExecutionEvent({
              executionId: normalizedExecutionId,
              eventType: 'task-failed',
              metadata: {
                category:
                  classifiedError.category,
                code: classifiedError.code,
                details:
                  classifiedError.details,
              },
            });
          }
        });
      }

      throw classifiedError;
    } finally {
      this.inFlightIdempotencyKeys.delete(
        normalizedIdempotencyKey,
      );
    }
  }

  resolveExistingExecution({
    existing,
    executionId,
    idempotencyKey,
    taskType,
    projectContext,
  }) {
    if (
      existing.executionId !== executionId &&
      existing.idempotencyKey === idempotencyKey
    ) {
      throw new TaskExecutionError({
        message:
          `Idempotency key "${idempotencyKey}" đã thuộc execution "${existing.executionId}".`,
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'IDEMPOTENCY_KEY_CONFLICT',
        taskType,
        executionId,
        details: {
          existingExecutionId:
            existing.executionId,
        },
      });
    }

    if (
      existing.taskType !== taskType ||
      existing.projectContext.projectId !==
        projectContext.projectId ||
      existing.projectContext.projectDirectory !==
        projectContext.projectDirectory
    ) {
      throw new TaskExecutionError({
        message:
          `Execution "${executionId}" đã tồn tại với contract khác.`,
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'EXECUTION_CONTRACT_CONFLICT',
        taskType,
        executionId,
      });
    }

    if (
      existing.status ===
      TASK_EXECUTION_STATUSES.COMPLETED
    ) {
      const artifacts =
        this.validateExecutionArtifacts(
          existing.executionId,
        );

      if (
        artifacts.every(
          (artifact) =>
            artifact.status ===
            ARTIFACT_STATUSES.COMMITTED,
        )
      ) {
        return {
          executionId: existing.executionId,
          taskType: existing.taskType,
          projectContext:
            existing.projectContext,
          output: existing.output,
          durable: {
            reused: true,
            idempotencyKey:
              existing.idempotencyKey,
            status: existing.status,
            artifacts,
          },
        };
      }

      this.store.markTaskNeedsReconciliation(
        existing.executionId,
        {
          category: 'filesystem',
          code: 'ARTIFACT_VALIDATION_FAILED',
          message:
            'Task đã completed nhưng artifact bị thiếu hoặc hỏng.',
          details: {
            artifactIds: artifacts.map(
              (artifact) => artifact.artifactId,
            ),
          },
        },
      );
    }

    const refreshed =
      this.store.getTaskExecution(
        existing.executionId,
      );

    if (
      DUPLICATE_BLOCKING_STATUSES.has(
        refreshed.status,
      )
    ) {
      throw new TaskExecutionError({
        message:
          `Execution "${refreshed.executionId}" đang ở trạng thái "${refreshed.status}" và cần xử lý trước khi retry.`,
        category: TASK_ERROR_CATEGORIES.VALIDATION,
        code: 'EXECUTION_REQUIRES_RECONCILIATION',
        taskType,
        executionId,
        details: {
          status: refreshed.status,
        },
      });
    }

    throw new TaskExecutionError({
      message:
        `Execution "${refreshed.executionId}" đã kết thúc với trạng thái "${refreshed.status}". Retry phải dùng attempt mới sau khi được Workflow Runtime cho phép.`,
      category: TASK_ERROR_CATEGORIES.VALIDATION,
      code: 'EXECUTION_ALREADY_TERMINAL',
      taskType,
      executionId,
      details: {
        status: refreshed.status,
      },
    });
  }

  commitArtifacts({
    executionId,
    projectContext,
    output,
  }) {
    const candidates = getArtifactCandidates(output);
    const committedArtifacts = [];

    for (const candidate of candidates) {
      const artifact = this.store.createArtifact({
        ...candidate,
        projectId: projectContext.projectId,
        executionId,
      });

      if (!fs.existsSync(candidate.filePath)) {
        this.store.updateArtifactStatus(
          artifact.artifactId,
          ARTIFACT_STATUSES.MISSING,
        );
        throw new TaskExecutionError({
          message:
            `Output artifact không tồn tại: ${candidate.filePath}`,
          category: TASK_ERROR_CATEGORIES.FILESYSTEM,
          code: 'ARTIFACT_MISSING',
          executionId,
          details: {
            artifactId: artifact.artifactId,
            filePath: candidate.filePath,
          },
        });
      }

      const stats = fs.statSync(candidate.filePath);
      if (!stats.isFile() || stats.size <= 0) {
        this.store.updateArtifactStatus(
          artifact.artifactId,
          ARTIFACT_STATUSES.CORRUPTED,
        );
        throw new TaskExecutionError({
          message:
            `Output artifact rỗng hoặc không hợp lệ: ${candidate.filePath}`,
          category: TASK_ERROR_CATEGORIES.FILESYSTEM,
          code: 'ARTIFACT_CORRUPTED',
          executionId,
          details: {
            artifactId: artifact.artifactId,
            filePath: candidate.filePath,
          },
        });
      }

      committedArtifacts.push(
        this.store.updateArtifactStatus(
          artifact.artifactId,
          ARTIFACT_STATUSES.COMMITTED,
          {
            sizeBytes: stats.size,
            checksum:
              calculateFileChecksum(
                candidate.filePath,
              ),
          },
        ),
      );
    }

    return committedArtifacts;
  }

  validateExecutionArtifacts(executionId) {
    const artifacts =
      this.store.listArtifactsByExecution(
        executionId,
      );

    return artifacts.map((artifact) => {
      let nextStatus =
        ARTIFACT_STATUSES.COMMITTED;

      if (!fs.existsSync(artifact.filePath)) {
        nextStatus = ARTIFACT_STATUSES.MISSING;
      } else {
        const stats = fs.statSync(artifact.filePath);

        if (!stats.isFile() || stats.size <= 0) {
          nextStatus =
            ARTIFACT_STATUSES.CORRUPTED;
        } else if (
          artifact.checksum &&
          calculateFileChecksum(
            artifact.filePath,
          ) !== artifact.checksum
        ) {
          nextStatus =
            ARTIFACT_STATUSES.CORRUPTED;
        }
      }

      if (nextStatus !== artifact.status) {
        return this.store.updateArtifactStatus(
          artifact.artifactId,
          nextStatus,
        );
      }

      return artifact;
    });
  }

  async cancel(taskType, executionId) {
    const execution =
      this.store.getTaskExecution(executionId);

    if (
      !execution ||
      execution.status !==
        TASK_EXECUTION_STATUSES.RUNNING
    ) {
      return false;
    }

    const cancelled = await this.registry.cancel(
      taskType,
      executionId,
    );

    if (cancelled) {
      this.store.transaction(() => {
        this.store.markTaskCancelled(
          executionId,
          {
            category: 'cancellation',
            code: 'TASK_CANCELLED',
            message:
              'Task đã được hủy theo yêu cầu.',
          },
        );
        this.store.appendExecutionEvent({
          executionId,
          eventType: 'task-cancelled',
          metadata: {
            source: 'durable-task-runner',
          },
        });
      });
    }

    return cancelled;
  }
}

module.exports = {
  DurableTaskRunner,
  getArtifactCandidates,
  calculateFileChecksum,
};
