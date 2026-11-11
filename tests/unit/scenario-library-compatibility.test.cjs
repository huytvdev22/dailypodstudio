'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  FirestoreSyncManager,
  SCENARIO_LIBRARY_COLLECTION,
  createScenarioId,
  getStoredScenarioId,
  normalizeLegacyScenarioReference,
  parseFirestoreFields,
} = require('../../electron/firestore-sync.cjs');
const {
  normalizeLegacyScenarioTemplates,
  normalizeScenarioTemplates,
} = require('../../electron/bpmn-definition-service.cjs');

function toDocument(configs, updateTime = '2026-11-11T00:00:00Z') {
  return {
    updateTime,
    fields: {
      scenarioTemplates: {
        arrayValue: {
          values: configs.scenarioTemplates.map((scenario) => ({
            mapValue: {
              fields: Object.fromEntries(
                Object.entries(scenario).map(([key, value]) => [
                  key,
                  Array.isArray(value)
                    ? {
                        arrayValue: {
                          values: value.map((item) =>
                            typeof item === 'string'
                              ? { stringValue: item }
                              : {
                                  mapValue: {
                                    fields: Object.fromEntries(
                                      Object.entries(item).map(
                                        ([itemKey, itemValue]) => [
                                          itemKey,
                                          { stringValue: String(itemValue) },
                                        ],
                                      ),
                                    ),
                                  },
                                },
                          ),
                        },
                      }
                    : { stringValue: String(value) },
                ]),
              ),
            },
          })),
        },
      },
    },
  };
}

function response({
  status = 200,
  document = {},
  text = '',
}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => document,
    text: async () => text,
  };
}

async function withMockedFetch(mock, callback) {
  const originalFetch = global.fetch;
  global.fetch = mock;
  try {
    return await callback();
  } finally {
    global.fetch = originalFetch;
  }
}

function createManager() {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'scenario-library-test-'),
  );
  return {
    directory,
    manager: new FirestoreSyncManager(directory),
  };
}

async function testScenarioIdCreation() {
  const first = createScenarioId();
  const second = createScenarioId();

  assert.match(
    first,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );
  assert.notStrictEqual(first, second);
}

async function testStoredIdPreservation() {
  assert.strictEqual(
    getStoredScenarioId({
      id: 'stable-id',
      title: 'Renamed Scenario',
    }),
    'stable-id',
  );
  assert.strictEqual(
    getStoredScenarioId({
      scenarioId: 'legacy-stored-id',
    }),
    'legacy-stored-id',
  );
  assert.strictEqual(
    getStoredScenarioId({
      title: 'Title is not an ID',
    }),
    null,
  );
}

async function testBpmnPickerUsesOnlyStoredIds() {
  const configs = {
    scenarioTemplates: [
      {
        id: 'stored-id',
        title: 'Stored',
        prompt: 'Stored prompt',
      },
      {
        title: 'Legacy title',
        prompt: 'Legacy prompt',
      },
    ],
  };

  const pickerScenarios = normalizeScenarioTemplates(configs);
  assert.deepStrictEqual(
    pickerScenarios.map((scenario) => scenario.id),
    ['stored-id'],
  );

  const source = JSON.stringify(configs);
  normalizeScenarioTemplates(configs);
  assert.strictEqual(JSON.stringify(configs), source);
  assert.strictEqual(
    Object.hasOwn(configs.scenarioTemplates[1], 'id'),
    false,
  );
}

async function testLegacyBpmnCompatibility() {
  const scenarios = normalizeLegacyScenarioTemplates({
    scenarioTemplates: [
      {
        title: 'Legacy title',
        prompt: 'Legacy prompt',
      },
      {
        id: 'stable-id',
        title: 'Stored title',
        prompt: 'Stored prompt',
      },
    ],
  });

  assert.strictEqual(scenarios[0].id, 'Legacy title');
  assert.strictEqual(scenarios[0].hasStoredId, false);
  assert.strictEqual(scenarios[1].id, 'stable-id');
  assert.strictEqual(scenarios[1].hasStoredId, true);
}

async function testAssignsIdToSelectedScenarioOnly() {
  const initialConfigs = {
    scenarioTemplates: [
      {
        title: 'First legacy',
        prompt: 'First prompt',
      },
      {
        id: 'preserved-id',
        title: 'Already stable',
        prompt: 'Stable prompt',
      },
      {
        title: 'Selected legacy',
        prompt: 'Selected prompt',
      },
    ],
  };
  const { directory, manager } = createManager();
  const calls = [];

  try {
    await withMockedFetch(async (url, options = {}) => {
      calls.push({ url: String(url), options });
      if (!options.method) {
        return response({
          document: toDocument(initialConfigs),
        });
      }

      const request = JSON.parse(options.body);
      const nextValues =
        request.fields.scenarioTemplates.arrayValue.values;
      return response({
        document: {
          fields: {
            scenarioTemplates: {
              arrayValue: {
                values: nextValues,
              },
            },
          },
        },
      });
    }, async () => {
      const result = await manager.assignScenarioId({
        email: 'test@example.com',
        reference: {
          index: 2,
          title: 'Selected legacy',
        },
      });

      assert.strictEqual(result.assigned, true);
      assert.match(
        result.scenario.id,
        /^[0-9a-f-]{36}$/i,
      );
      assert.strictEqual(
        result.configs.scenarioTemplates[0].id,
        undefined,
      );
      assert.strictEqual(
        result.configs.scenarioTemplates[1].id,
        'preserved-id',
      );
      assert.strictEqual(
        result.configs.scenarioTemplates[2].id,
        result.scenario.id,
      );
    });

    assert.strictEqual(calls.length, 2);
    assert.match(
      calls[1].url,
      /updateMask\.fieldPaths=scenarioTemplates/,
    );
    assert.match(
      calls[1].url,
      /currentDocument\.updateTime=/,
    );
    assert.strictEqual(calls[1].options.method, 'PATCH');

    const local = JSON.parse(
      fs.readFileSync(
        path.join(directory, 'synced_configs.json'),
        'utf8',
      ),
    );
    assert.strictEqual(
      local.scenarioTemplates[1].id,
      'preserved-id',
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testExistingIdIsNotReplaced() {
  const initialConfigs = {
    scenarioTemplates: [
      {
        id: 'existing-id',
        title: 'Renamed but stable',
        prompt: 'Prompt',
      },
    ],
  };
  const { directory, manager } = createManager();
  let requestCount = 0;

  try {
    await withMockedFetch(async () => {
      requestCount += 1;
      return response({
        document: toDocument(initialConfigs),
      });
    }, async () => {
      const result = await manager.assignScenarioId({
        email: 'test@example.com',
        reference: {
          index: 0,
          title: 'Renamed but stable',
        },
      });

      assert.strictEqual(result.assigned, false);
      assert.strictEqual(
        result.scenario.id,
        'existing-id',
      );
    });

    assert.strictEqual(requestCount, 1);
    assert.strictEqual(
      fs.existsSync(
        path.join(directory, 'synced_configs.json'),
      ),
      false,
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testCreateScenarioPersistsUuid() {
  const { directory, manager } = createManager();
  const initialConfigs = {
    scenarioTemplates: [
      {
        title: 'Legacy untouched',
        prompt: 'Legacy prompt',
      },
    ],
  };

  try {
    await withMockedFetch(async (_url, options = {}) => {
      if (!options.method) {
        return response({
          document: toDocument(initialConfigs),
        });
      }

      const request = JSON.parse(options.body);
      return response({
        document: {
          fields: {
            scenarioTemplates:
              request.fields.scenarioTemplates,
          },
        },
      });
    }, async () => {
      const result = await manager.createScenario({
        email: 'test@example.com',
        scenario: {
          title: 'New scenario',
          prompt: 'New prompt',
        },
      });

      assert.match(
        result.scenario.id,
        /^[0-9a-f-]{36}$/i,
      );
      assert.strictEqual(
        result.configs.scenarioTemplates[0].id,
        undefined,
      );
      assert.strictEqual(
        result.configs.scenarioTemplates[1].id,
        result.scenario.id,
      );
    });
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testCreateScenarioAlongsideLegacyObjectConfig() {
  const { directory, manager } = createManager();
  const legacyConfigs = {
    'Legacy scenario A': {
      prompt: 'Legacy prompt A',
      group: 'legacy',
    },
    'Legacy scenario B': {
      questions: [{ text: 'Legacy question B' }],
      group: 'legacy',
    },
    unrelatedSetting: {
      enabled: true,
    },
  };
  let patchRequest = null;

  try {
    await withMockedFetch(async (_url, options = {}) => {
      if (!options.method) {
        return response({
          document: {
            updateTime: '2026-11-11T00:00:00Z',
            fields: {
              'Legacy scenario A': {
                mapValue: {
                  fields: {
                    prompt: {
                      stringValue: 'Legacy prompt A',
                    },
                    group: {
                      stringValue: 'legacy',
                    },
                  },
                },
              },
              'Legacy scenario B': {
                mapValue: {
                  fields: {
                    questions: {
                      arrayValue: {
                        values: [
                          {
                            mapValue: {
                              fields: {
                                text: {
                                  stringValue:
                                    'Legacy question B',
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                    group: {
                      stringValue: 'legacy',
                    },
                  },
                },
              },
              unrelatedSetting: {
                mapValue: {
                  fields: {
                    enabled: {
                      booleanValue: true,
                    },
                  },
                },
              },
            },
          },
        });
      }

      patchRequest = {
        url: String(_url),
        options,
        body: JSON.parse(options.body),
      };

      return response({
        document: {
          fields: {
            ...toDocument({
              scenarioTemplates: [],
            }).fields,
            'Legacy scenario A': {
              mapValue: {
                fields: {
                  prompt: {
                    stringValue: 'Legacy prompt A',
                  },
                  group: {
                    stringValue: 'legacy',
                  },
                },
              },
            },
            'Legacy scenario B': {
              mapValue: {
                fields: {
                  questions: {
                    arrayValue: {
                      values: [
                        {
                          mapValue: {
                            fields: {
                              text: {
                                stringValue:
                                  'Legacy question B',
                              },
                            },
                          },
                        },
                      ],
                    },
                  },
                  group: {
                    stringValue: 'legacy',
                  },
                },
              },
            },
            unrelatedSetting: {
              mapValue: {
                fields: {
                  enabled: {
                    booleanValue: true,
                  },
                },
              },
            },
            scenarioTemplates:
              JSON.parse(options.body).fields
                .scenarioTemplates,
          },
        },
      });
    }, async () => {
      const result = await manager.createScenario({
        email: 'test@example.com',
        scenario: {
          title: 'New stable scenario',
          prompt: 'New prompt',
        },
      });

      assert.match(
        result.scenario.id,
        /^[0-9a-f-]{36}$/i,
      );
      assert.strictEqual(
        result.configs.scenarioTemplates.length,
        1,
      );
      assert.strictEqual(
        result.configs.scenarioTemplates[0].title,
        'New stable scenario',
      );
      assert.deepStrictEqual(
        result.configs['Legacy scenario A'],
        legacyConfigs['Legacy scenario A'],
      );
      assert.deepStrictEqual(
        result.configs['Legacy scenario B'],
        legacyConfigs['Legacy scenario B'],
      );
      assert.deepStrictEqual(
        result.configs.unrelatedSetting,
        legacyConfigs.unrelatedSetting,
      );
    });

    assert.ok(patchRequest);
    assert.strictEqual(
      patchRequest.options.method,
      'PATCH',
    );
    assert.match(
      patchRequest.url,
      /updateMask\.fieldPaths=scenarioTemplates/,
    );
    assert.strictEqual(
      Object.keys(patchRequest.body.fields).length,
      1,
    );
    assert.ok(
      patchRequest.body.fields.scenarioTemplates,
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testUpdateTimeConflictDoesNotChangeLocalConfig() {
  const { directory, manager } = createManager();
  const localConfigs = {
    scenarioTemplates: [
      {
        title: 'Local legacy',
        prompt: 'Local prompt',
      },
    ],
  };
  const localPath = path.join(
    directory,
    'synced_configs.json',
  );
  fs.writeFileSync(
    localPath,
    JSON.stringify(localConfigs, null, 2),
  );

  try {
    await assert.rejects(
      withMockedFetch(async (_url, options = {}) => {
        if (!options.method) {
          return response({
            document: toDocument(localConfigs),
          });
        }
        return response({
          status: 412,
          text: 'precondition failed',
        });
      }, () =>
        manager.assignScenarioId({
          email: 'test@example.com',
          reference: {
            index: 0,
            title: 'Local legacy',
          },
        }),
      ),
      /đồng bộ lại/i,
    );

    assert.deepStrictEqual(
      JSON.parse(fs.readFileSync(localPath, 'utf8')),
      localConfigs,
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testGenericWriteFailureDoesNotChangeLocalConfig() {
  const { directory, manager } = createManager();
  const localConfigs = {
    scenarioTemplates: [
      {
        title: 'Local legacy',
        prompt: 'Local prompt',
      },
    ],
  };
  const localPath = path.join(
    directory,
    'synced_configs.json',
  );
  fs.writeFileSync(
    localPath,
    JSON.stringify(localConfigs, null, 2),
  );

  try {
    await assert.rejects(
      withMockedFetch(async (_url, options = {}) => {
        if (!options.method) {
          return response({
            document: toDocument(localConfigs),
          });
        }
        return response({
          status: 500,
          text: 'server error',
        });
      }, () =>
        manager.createScenario({
          email: 'test@example.com',
          scenario: {
            title: 'Not persisted',
            prompt: 'Prompt',
          },
        }),
      ),
      /HTTP 500/,
    );

    assert.deepStrictEqual(
      JSON.parse(fs.readFileSync(localPath, 'utf8')),
      localConfigs,
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testFirestoreRoundTripPreservesLegacyData() {
  const source = {
    scenarioTemplates: [
      {
        title: 'Legacy',
        prompt: 'Prompt',
        questions: [{ text: 'Question' }],
      },
    ],
  };
  const parsed = parseFirestoreFields(
    toDocument(source).fields,
  );

  assert.deepStrictEqual(parsed, source);
  assert.strictEqual(
    Object.hasOwn(parsed.scenarioTemplates[0], 'id'),
    false,
  );
}

async function testCreatesScenarioInSeparateCollection() {
  const { directory, manager } = createManager();
  const calls = [];

  try {
    await withMockedFetch(async (url, options = {}) => {
      calls.push({
        url: String(url),
        options,
      });

      if (options.method === 'PATCH') {
        const fields = JSON.parse(options.body).fields;
        const id = fields.id.stringValue;
        return response({
          document: {
            name:
              `projects/test/databases/(default)/documents/` +
              `${SCENARIO_LIBRARY_COLLECTION}/test%40example.com/` +
              `scenarios/${id}`,
            createTime: '2026-11-11T01:00:00Z',
            updateTime: '2026-11-11T01:00:00Z',
            fields,
          },
        });
      }

      return response({
        document: {
          documents: [],
        },
      });
    }, async () => {
      const result =
        await manager.createScenarioLibraryItem({
          email: 'test@example.com',
          scenario: {
            title: 'Managed scenario',
            prompt: 'Managed prompt',
          },
        });

      assert.match(
        result.scenario.id,
        /^[0-9a-f-]{36}$/i,
      );
      assert.strictEqual(
        result.scenario.title,
        'Managed scenario',
      );
    });

    assert.strictEqual(calls.length, 2);
    assert.strictEqual(
      calls[0].options.method,
      'PATCH',
    );
    assert.match(
      calls[0].url,
      /scenario_libraries\/test%40example\.com\/scenarios\//,
    );
    assert.match(
      calls[0].url,
      /currentDocument\.exists=false/,
    );
    assert.doesNotMatch(
      calls[0].url,
      /\/configs\//,
    );
    assert.match(
      calls[1].url,
      /scenario_libraries\/test%40example\.com\/scenarios\?pageSize=1000/,
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testMigratesSingleLegacyConfigKeyWithoutMutation() {
  const { directory, manager } = createManager();
  const legacyDocument = {
    updateTime: '2026-11-11T02:00:00Z',
    fields: {
      'Legacy A': {
        mapValue: {
          fields: {
            prompt: {
              stringValue: 'Prompt A',
            },
            group: {
              stringValue: 'legacy',
            },
          },
        },
      },
      'Legacy B': {
        mapValue: {
          fields: {
            prompt: {
              stringValue: 'Prompt B',
            },
            group: {
              stringValue: 'legacy',
            },
          },
        },
      },
    },
  };
  const calls = [];

  try {
    await withMockedFetch(async (url, options = {}) => {
      calls.push({
        url: String(url),
        options,
      });

      if (
        String(url).includes('/configs/') &&
        !options.method
      ) {
        return response({
          document: legacyDocument,
        });
      }

      if (options.method === 'PATCH') {
        const fields = JSON.parse(options.body).fields;
        const id = fields.id.stringValue;
        return response({
          document: {
            name:
              `projects/test/databases/(default)/documents/` +
              `${SCENARIO_LIBRARY_COLLECTION}/test%40example.com/` +
              `scenarios/${id}`,
            fields,
          },
        });
      }

      return response({
        document: {
          documents: [],
        },
      });
    }, async () => {
      const result =
        await manager.migrateLegacyScenario({
          email: 'test@example.com',
          reference: {
            sourceType: 'legacy-config-key',
            key: 'Legacy B',
            title: 'Legacy B',
          },
        });

      assert.strictEqual(
        result.scenario.title,
        'Legacy B',
      );
      assert.strictEqual(
        result.scenario.prompt,
        'Prompt B',
      );
      assert.strictEqual(
        result.scenario.migrationSource.type,
        'legacy-config-key',
      );
      assert.strictEqual(
        result.scenario.migrationSource.key,
        'Legacy B',
      );
      assert.strictEqual(
        result.sourceUnchanged,
        true,
      );
    });

    const writeCalls = calls.filter(
      (call) => call.options.method === 'PATCH',
    );
    assert.strictEqual(writeCalls.length, 1);
    assert.match(
      writeCalls[0].url,
      /scenario_libraries\//,
    );
    assert.doesNotMatch(
      writeCalls[0].url,
      /\/configs\//,
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testMigratesSelectedLegacyArrayItemOnly() {
  const configs = {
    scenarioTemplates: [
      {
        title: 'Legacy first',
        prompt: 'First prompt',
      },
      {
        title: 'Legacy selected',
        prompt: 'Selected prompt',
      },
    ],
  };
  const before = JSON.stringify(configs);
  const selected = normalizeLegacyScenarioReference(
    configs,
    {
      sourceType: 'scenarioTemplates',
      index: 1,
      title: 'Legacy selected',
    },
  );

  assert.strictEqual(
    selected.scenario.title,
    'Legacy selected',
  );
  assert.strictEqual(
    selected.scenario.prompt,
    'Selected prompt',
  );
  assert.strictEqual(
    selected.source.index,
    1,
  );
  assert.strictEqual(
    JSON.stringify(configs),
    before,
  );
  assert.strictEqual(
    Object.hasOwn(configs.scenarioTemplates[1], 'id'),
    false,
  );
}

async function testScenarioLibraryWriteFailureKeepsLocalCache() {
  const { directory, manager } = createManager();
  const localLibrary = {
    scenarios: [
      {
        id: 'existing-managed-id',
        title: 'Existing managed scenario',
        prompt: 'Existing prompt',
      },
    ],
    syncedAt: '2026-11-11T03:00:00Z',
  };
  const localPath = path.join(
    directory,
    'scenario_library.json',
  );
  fs.writeFileSync(
    localPath,
    JSON.stringify(localLibrary, null, 2),
  );

  try {
    await assert.rejects(
      withMockedFetch(
        async () =>
          response({
            status: 500,
            text: 'server failure',
          }),
        () =>
          manager.createScenarioLibraryItem({
            email: 'test@example.com',
            scenario: {
              title: 'Failed scenario',
              prompt: 'Failed prompt',
            },
          }),
      ),
      /HTTP 500/,
    );

    assert.deepStrictEqual(
      JSON.parse(fs.readFileSync(localPath, 'utf8')),
      localLibrary,
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testUpdatesSelectedScenarioWithConcurrencyGuard() {
  const { directory, manager } = createManager();
  const calls = [];
  const updateTime = '2026-11-11T04:00:00Z';

  try {
    await withMockedFetch(async (url, options = {}) => {
      calls.push({
        url: String(url),
        options,
      });

      if (options.method === 'PATCH') {
        const fields = JSON.parse(options.body).fields;
        return response({
          document: {
            name:
              'projects/test/databases/(default)/documents/' +
              `${SCENARIO_LIBRARY_COLLECTION}/test%40example.com/` +
              'scenarios/managed-id',
            createTime: '2026-11-11T03:00:00Z',
            updateTime: '2026-11-11T04:01:00Z',
            fields: {
              id: {
                stringValue: 'managed-id',
              },
              ...fields,
            },
          },
        });
      }

      return response({
        document: {
          documents: [],
        },
      });
    }, async () => {
      const result =
        await manager.updateScenarioLibraryItem({
          email: 'test@example.com',
          scenario: {
            id: 'managed-id',
            title: 'Updated title',
            prompt: 'Updated prompt',
            group: 'CDP',
            questions: [],
            tags: ['updated'],
            updateTime,
          },
        });

      assert.strictEqual(
        result.scenario.id,
        'managed-id',
      );
      assert.strictEqual(
        result.scenario.title,
        'Updated title',
      );
    });

    assert.strictEqual(calls.length, 2);
    assert.strictEqual(
      calls[0].options.method,
      'PATCH',
    );
    assert.match(
      calls[0].url,
      /scenario_libraries\/test%40example\.com\/scenarios\/managed-id/,
    );
    assert.match(
      calls[0].url,
      /currentDocument\.updateTime=2026-11-11T04%3A00%3A00Z/,
    );
    assert.match(
      calls[0].url,
      /updateMask\.fieldPaths=title/,
    );
    assert.match(
      calls[0].url,
      /updateMask\.fieldPaths=prompt/,
    );
    assert.doesNotMatch(
      calls[0].url,
      /\/configs\//,
    );

    const requestFields =
      JSON.parse(calls[0].options.body).fields;
    assert.strictEqual(
      requestFields.title.stringValue,
      'Updated title',
    );
    assert.strictEqual(
      requestFields.prompt.stringValue,
      'Updated prompt',
    );
    assert.strictEqual(
      Object.hasOwn(requestFields, 'id'),
      false,
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testArchivesScenarioWithoutDeletingDocument() {
  const { directory, manager } = createManager();
  const calls = [];
  const updateTime = '2026-11-11T05:00:00Z';

  try {
    await withMockedFetch(async (url, options = {}) => {
      calls.push({
        url: String(url),
        options,
      });

      if (options.method === 'PATCH') {
        const fields = JSON.parse(options.body).fields;
        return response({
          document: {
            name:
              'projects/test/databases/(default)/documents/' +
              `${SCENARIO_LIBRARY_COLLECTION}/test%40example.com/` +
              'scenarios/managed-id',
            updateTime: '2026-11-11T05:01:00Z',
            fields: {
              id: {
                stringValue: 'managed-id',
              },
              title: {
                stringValue: 'Archived scenario',
              },
              prompt: {
                stringValue: 'Archived prompt',
              },
              ...fields,
            },
          },
        });
      }

      return response({
        document: {
          documents: [],
        },
      });
    }, async () => {
      const result =
        await manager.archiveScenarioLibraryItem({
          email: 'test@example.com',
          scenarioId: 'managed-id',
          expectedUpdateTime: updateTime,
        });

      assert.strictEqual(
        result.scenario.archived,
        true,
      );
    });

    assert.strictEqual(calls.length, 2);
    assert.strictEqual(
      calls[0].options.method,
      'PATCH',
    );
    assert.notStrictEqual(
      calls[0].options.method,
      'DELETE',
    );
    assert.match(
      calls[0].url,
      /updateMask\.fieldPaths=archived/,
    );
    assert.match(
      calls[0].url,
      /currentDocument\.updateTime=2026-11-11T05%3A00%3A00Z/,
    );

    const requestFields =
      JSON.parse(calls[0].options.body).fields;
    assert.strictEqual(
      requestFields.archived.booleanValue,
      true,
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function testUpdateConflictKeepsScenarioLibraryCache() {
  const { directory, manager } = createManager();
  const localLibrary = {
    scenarios: [
      {
        id: 'managed-id',
        title: 'Original title',
        prompt: 'Original prompt',
        updateTime: '2026-11-11T06:00:00Z',
      },
    ],
    syncedAt: '2026-11-11T06:00:00Z',
  };
  const localPath = path.join(
    directory,
    'scenario_library.json',
  );
  fs.writeFileSync(
    localPath,
    JSON.stringify(localLibrary, null, 2),
  );

  try {
    await assert.rejects(
      withMockedFetch(
        async () =>
          response({
            status: 412,
            text: 'precondition failed',
          }),
        () =>
          manager.updateScenarioLibraryItem({
            email: 'test@example.com',
            scenario: {
              id: 'managed-id',
              title: 'Conflicting title',
              prompt: 'Conflicting prompt',
              updateTime:
                '2026-11-11T06:00:00Z',
            },
          }),
      ),
      /đã thay đổi trên Firestore/,
    );

    assert.deepStrictEqual(
      JSON.parse(fs.readFileSync(localPath, 'utf8')),
      localLibrary,
    );
  } finally {
    fs.rmSync(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function run() {
  const tests = [
    testScenarioIdCreation,
    testStoredIdPreservation,
    testBpmnPickerUsesOnlyStoredIds,
    testLegacyBpmnCompatibility,
    testAssignsIdToSelectedScenarioOnly,
    testExistingIdIsNotReplaced,
    testCreateScenarioPersistsUuid,
    testCreateScenarioAlongsideLegacyObjectConfig,
    testUpdateTimeConflictDoesNotChangeLocalConfig,
    testGenericWriteFailureDoesNotChangeLocalConfig,
    testFirestoreRoundTripPreservesLegacyData,
    testCreatesScenarioInSeparateCollection,
    testMigratesSingleLegacyConfigKeyWithoutMutation,
    testMigratesSelectedLegacyArrayItemOnly,
    testScenarioLibraryWriteFailureKeepsLocalCache,
    testUpdatesSelectedScenarioWithConcurrencyGuard,
    testArchivesScenarioWithoutDeletingDocument,
    testUpdateConflictKeepsScenarioLibraryCache,
  ];

  for (const test of tests) {
    await test();
    console.log(`PASS ${test.name}`);
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
