'use strict';

const assert = require('node:assert');
const {
  AutomationExecutionGuard,
} = require('../../electron/automation-execution-guard.cjs');

console.log('🧪 Bắt đầu Unit Test cho Automation Execution Guard...');

const projectA = {
  projectId: 'project-a',
  projectDirectory: '/projects/project-a',
};
const projectB = {
  projectId: 'project-b',
  projectDirectory: '/projects/project-b',
};

console.log('--- 1. Project đầu tiên giành quyền thực thi ---');
{
  const guard = new AutomationExecutionGuard();
  const lease = guard.acquire({
    ...projectA,
    kind: 'scenario',
  });

  assert.strictEqual(guard.isBusy(), true);
  assert.strictEqual(guard.isOwnedByProject(projectA.projectId), true);
  assert.strictEqual(guard.getOwner().projectId, projectA.projectId);
  assert.strictEqual(guard.getOwner().kind, 'scenario');
  assert.strictEqual(lease.projectDirectory, projectA.projectDirectory);
}
console.log('✅ Guard ghi nhận đúng Project và loại automation.');

console.log('--- 2. Project khác không thể chạy đồng thời ---');
{
  const guard = new AutomationExecutionGuard();
  guard.acquire({
    ...projectA,
    kind: 'audio',
  });

  assert.throws(
    () =>
      guard.acquire({
        ...projectB,
        kind: 'scenario',
      }),
    /Project "project-a" đang chạy audio/,
  );

  assert.strictEqual(guard.getOwner().projectId, projectA.projectId);
}
console.log('✅ Project B bị từ chối và ownership của Project A được giữ nguyên.');

console.log('--- 3. Không thể Start hai lần trong cùng Project ---');
{
  const guard = new AutomationExecutionGuard();
  guard.acquire({
    ...projectA,
    kind: 'scenario',
  });

  assert.throws(
    () =>
      guard.acquire({
        ...projectA,
        kind: 'audio',
      }),
    /Project hiện tại đang chạy scenario/,
  );
}
console.log('✅ Start chồng chéo trong cùng Project bị chặn.');

console.log('--- 4. Chỉ lease sở hữu mới được giải phóng guard ---');
{
  const guard = new AutomationExecutionGuard();
  const lease = guard.acquire({
    ...projectA,
    kind: 'audio',
  });

  assert.strictEqual(
    guard.release({
      ...lease,
      token: lease.token + 1,
    }),
    false,
  );
  assert.strictEqual(guard.isBusy(), true);
  assert.strictEqual(guard.release(lease), true);
  assert.strictEqual(guard.isBusy(), false);
  assert.strictEqual(guard.getOwner(), null);

  // Kiểm tra phương thức lease.release() tự giải phóng
  const lease2 = guard.acquire({
    ...projectA,
    kind: 'scenario',
  });
  assert.strictEqual(guard.isBusy(), true);
  assert.strictEqual(typeof lease2.release, 'function');
  assert.strictEqual(lease2.release(), true);
  assert.strictEqual(guard.isBusy(), false);
}
console.log('✅ Lease sai không làm mất ownership; lease đúng giải phóng thành công.');

console.log('--- 5. Project khác có thể chạy sau khi cleanup hoàn tất ---');
{
  const guard = new AutomationExecutionGuard();
  const firstLease = guard.acquire({
    ...projectA,
    kind: 'scenario',
  });

  guard.release(firstLease);

  const secondLease = guard.acquire({
    ...projectB,
    kind: 'audio',
  });

  assert.strictEqual(secondLease.projectId, projectB.projectId);
  assert.strictEqual(guard.isOwnedByProject(projectB.projectId), true);
}
console.log('✅ Ownership được chuyển an toàn sau khi Project A giải phóng.');

console.log('--- 6. Context thiếu dữ liệu bị từ chối ---');
{
  const guard = new AutomationExecutionGuard();

  assert.throws(
    () =>
      guard.acquire({
        projectId: '',
        projectDirectory: projectA.projectDirectory,
        kind: 'audio',
      }),
    /Project Context phải có projectId và projectDirectory/,
  );

  assert.throws(
    () =>
      guard.acquire({
        ...projectA,
        kind: '',
      }),
    /Automation kind là bắt buộc/,
  );
}
console.log('✅ Guard từ chối Project Context hoặc automation kind không hợp lệ.');

console.log('🎉 TOÀN BỘ TEST AUTOMATION EXECUTION GUARD ĐÃ VƯỢT QUA!');
