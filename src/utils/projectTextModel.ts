import type {
  GatewayReasoningLevel,
  ProjectData,
  WebGatewayModel,
  WebGatewaySettings,
} from '../types';

export const DEFAULT_FALLBACK_TEXT_MODEL = 'ai-studio/gemini-4-hydrogen';
export const DEFAULT_FALLBACK_REASONING: GatewayReasoningLevel = 'high';

export function normalizeTextProvider(raw?: string | null): string {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean === 'ai-studio-pw') return 'ai-studio';
  return clean;
}

export function extractTextProviderFromModel(modelId?: string | null): string {
  const clean = String(modelId || '').trim().toLowerCase();
  if (!clean) return '';
  const slashIdx = clean.indexOf('/');
  const rawProvider = slashIdx === -1 ? clean : clean.slice(0, slashIdx);
  return normalizeTextProvider(rawProvider);
}

export function getGatewayModelProvider(model: WebGatewayModel): string {
  return extractTextProviderFromModel(model.provider || model.id);
}

export function isTtsGatewayModel(modelId?: string | null): boolean {
  return /tts/i.test(String(modelId || ''));
}

export function filterModelsByProvider(
  models: WebGatewayModel[],
  provider?: string | null,
  extraModelIds: Array<string | null | undefined> = [],
): WebGatewayModel[] {
  const targetProvider = normalizeTextProvider(provider);
  const byId = new Map<string, WebGatewayModel>();

  for (const model of models) {
    const id = String(model?.id || '').trim();
    if (!id || isTtsGatewayModel(id)) continue;
    const modelProvider = getGatewayModelProvider(model);
    if (targetProvider && modelProvider !== targetProvider) continue;
    if (!byId.has(id)) {
      byId.set(id, {
        ...model,
        id,
        provider: model.provider || modelProvider || null,
      });
    }
  }

  for (const rawExtra of extraModelIds) {
    const id = String(rawExtra || '').trim();
    if (!id || byId.has(id) || isTtsGatewayModel(id)) continue;
    const extraProvider = extractTextProviderFromModel(id);
    if (targetProvider && extraProvider !== targetProvider) continue;
    byId.set(id, {
      id,
      displayName: id,
      provider: extraProvider || null,
      description: null,
    });
  }

  return Array.from(byId.values());
}

export function normalizeReasoningOrEmpty(
  raw?: string | null,
): GatewayReasoningLevel | '' {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'low' || clean === 'medium' || clean === 'high') {
    return clean;
  }
  return '';
}

export interface UiProjectTextConfig {
  lockedProvider: string;
  textProvider: string;
  textModel: string;
  textReasoning: GatewayReasoningLevel;
  isProviderLocked: boolean;
}

export function resolveUiProjectTextConfig(
  project?: ProjectData | null,
  gatewaySettings?: Partial<WebGatewaySettings> | null,
): UiProjectTextConfig {
  const defaultTextModel =
    String(
      gatewaySettings?.defaultTextModel || DEFAULT_FALLBACK_TEXT_MODEL,
    ).trim() || DEFAULT_FALLBACK_TEXT_MODEL;
  const defaultReasoning =
    normalizeReasoningOrEmpty(gatewaySettings?.defaultReasoning) ||
    DEFAULT_FALLBACK_REASONING;

  const settings = project?.settings as
    | {
        textProvider?: string;
        textModel?: string;
        textReasoning?: string;
      }
    | undefined;

  const lockedProvider = normalizeTextProvider(settings?.textProvider);
  const projectTextModel = String(settings?.textModel || '').trim();
  const projectTextReasoning = normalizeReasoningOrEmpty(settings?.textReasoning);

  let textModel = projectTextModel || defaultTextModel;
  if (
    lockedProvider &&
    extractTextProviderFromModel(textModel) !== lockedProvider
  ) {
    textModel = defaultTextModel;
  }

  const textReasoning = projectTextReasoning || defaultReasoning;
  const textProvider = lockedProvider || extractTextProviderFromModel(textModel);

  return {
    lockedProvider,
    textProvider,
    textModel,
    textReasoning,
    isProviderLocked: Boolean(lockedProvider),
  };
}
