declare module '@bpmn-io/properties-panel' {
  export const CheckboxEntry: unknown;
  export const NumberFieldEntry: unknown;
  export const SelectEntry: unknown;
  export const TextAreaEntry: unknown;
  export const TextFieldEntry: unknown;
  export const ListGroup: unknown;
  export const ListItem: unknown;
  export const CollapsibleEntry: unknown;
  export const isCheckboxEntryEdited: unknown;
  export const isNumberFieldEntryEdited: unknown;
  export const isSelectEntryEdited: unknown;
  export const isTextAreaEntryEdited: unknown;
  export const isTextFieldEntryEdited: unknown;
}

declare module 'bpmn-js-properties-panel' {
  export const BpmnPropertiesPanelModule: Record<
    string,
    unknown
  >;
  export const BpmnPropertiesProviderModule: Record<
    string,
    unknown
  >;
}
