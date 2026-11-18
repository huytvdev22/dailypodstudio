'use strict';

/**
 * Runtime guard bảo đảm toàn ứng dụng chỉ có một Project sở hữu quyền chạy
 * automation tại một thời điểm.
 *
 * Guard chỉ quản lý ownership và lifecycle. Các Gateway Runner/Service vẫn
 * chịu trách nhiệm dừng và cleanup request của chính mình. Thiết kế này cho
 * phép Workflow Manager tiếp quản ownership mà không làm thay đổi contract của executor.
 */
class AutomationExecutionGuard {
  constructor() {
    this.owner = null;
    this.nextToken = 1;
  }

  acquire({ projectId, projectDirectory, kind }) {
    const normalizedProjectId = String(projectId || '').trim();
    const normalizedProjectDirectory = String(
      projectDirectory || '',
    ).trim();
    const normalizedKind = String(kind || '').trim();

    if (!normalizedProjectId || !normalizedProjectDirectory) {
      throw new Error(
        'Project Context phải có projectId và projectDirectory.',
      );
    }

    if (!normalizedKind) {
      throw new Error('Automation kind là bắt buộc.');
    }

    if (this.owner) {
      const ownerDescription =
        this.owner.projectId === normalizedProjectId
          ? `Project hiện tại đang chạy ${this.owner.kind}.`
          : `Project "${this.owner.projectId}" đang chạy ${this.owner.kind}.`;

      throw new Error(
        `${ownerDescription} Hãy dừng automation hiện tại trước khi bắt đầu tác vụ mới.`,
      );
    }

    const lease = {
      token: this.nextToken,
      projectId: normalizedProjectId,
      projectDirectory: normalizedProjectDirectory,
      kind: normalizedKind,
      acquiredAt: new Date().toISOString(),
    };
    lease.release = () => this.release(lease);
    Object.freeze(lease);

    this.nextToken += 1;
    this.owner = lease;
    return lease;
  }

  release(lease) {
    if (!this.owner || !lease) return false;

    if (this.owner.token !== lease.token) {
      return false;
    }

    this.owner = null;
    return true;
  }

  getOwner() {
    if (!this.owner) return null;
    return {
      token: this.owner.token,
      projectId: this.owner.projectId,
      projectDirectory: this.owner.projectDirectory,
      kind: this.owner.kind,
      acquiredAt: this.owner.acquiredAt,
    };
  }

  isBusy() {
    return this.owner !== null;
  }

  isOwnedByProject(projectId) {
    return (
      this.owner !== null &&
      this.owner.projectId === String(projectId || '').trim()
    );
  }
}

module.exports = {
  AutomationExecutionGuard,
};
