const dailyPodcastModdle = {
  name: 'DailyPodcastStudio',
  uri: 'https://dailypodcast.studio/schema/bpmn',
  prefix: 'dps',
  xml: {
    tagAlias: 'lowerCase',
  },
  types: [
    {
      name: 'ServiceTaskBinding',
      extends: ['bpmn:ServiceTask'],
      properties: [
        {
          name: 'taskType',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'scenarioId',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'scenarioName',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'scenarioContentHash',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'executionMode',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'startAt',
          isAttr: true,
          type: 'Integer',
        },
        {
          name: 'continueChatSession',
          isAttr: true,
          type: 'Boolean',
          default: true,
        },
        {
          name: 'inputMappings',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'outputMappings',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'executionSettings',
          isAttr: true,
          type: 'String',
        },
      ],
    },
    {
      name: 'UserTaskBinding',
      extends: ['bpmn:UserTask'],
      properties: [
        {
          name: 'outputMappings',
          isAttr: true,
          type: 'String',
        },
        {
          name: 'formFields',
          isAttr: true,
          type: 'String',
        },
      ],
    },
  ],
  enumerations: [],
  associations: [],
};

export default dailyPodcastModdle;
