'use strict';

const {
  BLOCK_IO_SPECS,
  getBlockIoSpec,
  getBlockOutputSchema,
  getPrimaryOutputValue,
  resolveUnifiedFieldBinding,
} = require('./block-io-registry.cjs');

/**
 * Hợp đồng chuẩn cho mỗi Workflow Block (Composition + Declarative Spec).
 * Chuẩn hóa cổng (1 in / 1 out hoặc 2 nhánh Control Flow), input binding và output schema.
 */
class BaseWorkflowBlock {
  constructor(spec) {
    if (!spec || !spec.type) {
      throw new Error('BaseWorkflowBlock yêu cầu spec.type hợp lệ.');
    }
    this.type = spec.type;
    this.spec = Object.freeze({ ...spec });
  }

  getSpec() {
    return this.spec;
  }

  definePorts() {
    return {
      inputs: [...(this.spec.inputs || [])],
      outputs: [...(this.spec.outputs || [])],
      legacyInputs: [...(this.spec.legacyInputs || [])],
      legacyOutputs: [...(this.spec.legacyOutputs || [])],
    };
  }

  getOutputSchema(node = null) {
    return getBlockOutputSchema(node || { type: this.type, data: {} });
  }

  /**
   * Chuẩn hóa input cho node từ các dây nối (`rawInputs`) kết hợp `node.data.inputBindings`.
   */
  resolveInputs(node, rawInputs = {}, ctx = {}) {
    const resolved = { ...rawInputs };
    const bindings =
      node?.data?.inputBindings &&
      typeof node.data.inputBindings === 'object' &&
      !Array.isArray(node.data.inputBindings)
        ? node.data.inputBindings
        : null;

    if (bindings) {
      for (const [fieldKey, binding] of Object.entries(bindings)) {
        const result = resolveUnifiedFieldBinding(binding, {
          ...ctx,
          fallbackValue:
            resolved[fieldKey] !== undefined ? resolved[fieldKey] : resolved.in,
        });
        if (result.handled) {
          resolved[fieldKey] = result.value;
        }
      }
    }

    if (
      this.spec.primaryInput &&
      resolved[this.spec.primaryInput] === undefined &&
      resolved.in !== undefined
    ) {
      resolved[this.spec.primaryInput] = resolved.in;
    }

    return resolved;
  }

  validateOutput(outputs) {
    if (!outputs || typeof outputs !== 'object' || Array.isArray(outputs)) {
      return {};
    }
    return outputs;
  }

  getPrimaryOutput(outputs, sourceHandle = 'out', nodeData = null) {
    return getPrimaryOutputValue(this.type, outputs, sourceHandle, nodeData);
  }

  async execute(context) {
    if (typeof this.spec.handler === 'function') {
      return this.spec.handler(context);
    }
    throw new Error(`Block "${this.type}" chưa gắn handler thực thi.`);
  }
}

class BlockRegistry {
  constructor() {
    this.blocks = new Map();
  }

  register(blockOrSpec) {
    const block =
      blockOrSpec instanceof BaseWorkflowBlock
        ? blockOrSpec
        : new BaseWorkflowBlock(blockOrSpec);
    this.blocks.set(block.type, block);
    return this;
  }

  get(type) {
    return this.blocks.get(type) || null;
  }

  has(type) {
    return this.blocks.has(type);
  }

  listTypes() {
    return Array.from(this.blocks.keys());
  }

  listSpecs() {
    return Array.from(this.blocks.values()).map((block) => block.getSpec());
  }

  resolveNodeInputs(node, rawInputs = {}, ctx = {}) {
    const block = this.get(node?.type);
    if (!block) {
      const spec = getBlockIoSpec(node?.type);
      if (!spec) return { ...rawInputs };
      return new BaseWorkflowBlock(spec).resolveInputs(node, rawInputs, ctx);
    }
    return block.resolveInputs(node, rawInputs, ctx);
  }
}

function createDefaultBlockRegistry() {
  const registry = new BlockRegistry();
  for (const spec of Object.values(BLOCK_IO_SPECS)) {
    registry.register(new BaseWorkflowBlock(spec));
  }
  return registry;
}

const defaultBlockRegistry = createDefaultBlockRegistry();

module.exports = {
  BaseWorkflowBlock,
  BlockRegistry,
  createDefaultBlockRegistry,
  defaultBlockRegistry,
};
