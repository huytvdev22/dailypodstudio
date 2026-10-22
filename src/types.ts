// src/types.ts
// Các kiểu dữ liệu cốt lõi của Daily Podcast Studio

export interface GoogleUser {
  email: string;
  name: string;
  avatar?: string;
  accessToken?: string;
  updatedAt?: string;
}

export interface SpeechProfile {
  InputValue1?: string;
  InputValue2?: string;
  Voice1?: string;
  Voice2?: string;
  scene?: string;
  sceneInstructions?: string;
  sampleContext?: string;
  styleInstructions?: string;
  autoSetValue?: boolean;
  autoPasteClipboard?: boolean;
}

export interface SpeechProfilesData {
  profiles: Record<string, SpeechProfile>;
  activeProfileName: string;
}

export interface ScenarioTemplate {
  id?: string;
  title: string;
  prompt: string;
  group?: string;
  channel?: 'cdp' | 'jdp' | 'spd' | string;
  questions?: Array<{ text?: string; type?: string }>;
  tags?: string[];
  createdAt?: string;
}

export type ConfigsData = Record<string, any>;

export interface SyncResult {
  email: string;
  timestamp: string;
  configs?: ConfigsData;
  speechProfiles?: SpeechProfilesData;
  errors: string[];
}

export interface SyncProgressPayload {
  status: 'syncing' | 'completed' | 'error';
  email?: string;
  result?: SyncResult;
  error?: string;
}

export interface PodcastStudioAPI {
  loginGoogle: () => Promise<GoogleUser | null>;
  saveGoogleUser: (user: Partial<GoogleUser> & { email: string }) => Promise<GoogleUser>;
  getGoogleUser: () => Promise<GoogleUser | null>;
  logoutGoogle: () => Promise<boolean>;

  syncConfigs: (email?: string) => Promise<SyncResult>;
  getLocalConfigs: () => Promise<ConfigsData>;
  getLocalProfiles: () => Promise<SpeechProfilesData>;

  minimizeWindow: () => Promise<void>;
  maximizeWindow: () => Promise<void>;
  closeWindow: () => Promise<void>;

  onSyncProgress: (cb: (payload: SyncProgressPayload) => void) => () => void;
  onLog: (cb: (msg: string) => void) => () => void;
}

declare global {
  interface Window {
    podcastStudioApi: PodcastStudioAPI;
  }
}
