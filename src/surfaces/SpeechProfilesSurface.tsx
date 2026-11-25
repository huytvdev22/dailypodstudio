import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Mic,
  Plus,
  Save,
  Star,
  Trash2,
} from 'lucide-react';
import {
  SpeechProfile,
  SpeechProfileSource,
  SpeechProfilesData,
} from '../types';
import { Button } from '../components/Button';
import {
  compareUpdatedAtDesc,
  formatCompactUpdatedAt,
} from '../utils/formatTimestamp';
import styles from './SpeechProfilesSurface.module.css';

export interface SpeechProfilesSurfaceProps {
  profilesData: SpeechProfilesData | null;
  onRefreshProfiles: () => Promise<void>;
  onNotify: (message: string) => void;
}

interface EditableProfileForm {
  originalName: string | null;
  name: string;
  InputValue1: string;
  Voice1: string;
  InputValue2: string;
  Voice2: string;
  scene: string;
  sampleContext: string;
  setAsActive: boolean;
}

const DEFAULT_VOICE_PRESETS = [
  'Zephyr',
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
];

function toEditableForm(
  name: string | null,
  profile: SpeechProfile | null,
  isDefault: boolean,
): EditableProfileForm {
  if (!name || !profile) {
    return {
      originalName: null,
      name: '',
      InputValue1: '',
      Voice1: 'Charon',
      InputValue2: '',
      Voice2: 'Aoede',
      scene: '',
      sampleContext: '',
      setAsActive: false,
    };
  }

  return {
    originalName: name,
    name,
    InputValue1: profile.InputValue1 || '',
    Voice1: profile.Voice1 || 'Charon',
    InputValue2: profile.InputValue2 || '',
    Voice2: profile.Voice2 || 'Aoede',
    scene: profile.scene ?? profile.sceneInstructions ?? '',
    sampleContext: profile.sampleContext ?? profile.styleInstructions ?? '',
    setAsActive: isDefault,
  };
}

function getSourceLabel(source?: SpeechProfileSource): string {
  if (source === 'synced') return 'Cloud';
  if (source === 'overridden') return 'Đã tuỳ chỉnh';
  return 'Local';
}

export const SpeechProfilesSurface: React.FC<SpeechProfilesSurfaceProps> = ({
  profilesData,
  onRefreshProfiles,
  onNotify,
}) => {
  const entries = useMemo(() => {
    const profiles = profilesData?.profiles || {};
    return Object.entries(profiles)
      .map(([name, profile]) => ({
        name,
        profile,
        source: profilesData?.profileSources?.[name],
        isActive: profilesData?.activeProfileName === name,
      }))
      .sort((a, b) =>
        compareUpdatedAtDesc(a.profile.updatedAt, b.profile.updatedAt),
      );
  }, [profilesData]);

  const [voicePresets, setVoicePresets] = useState<string[]>(DEFAULT_VOICE_PRESETS);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedName, setSelectedName] = useState<string | null>(
    entries[0]?.name || null,
  );
  const [isCreatingNew, setIsCreatingNew] = useState(entries.length === 0);
  const [form, setForm] = useState<EditableProfileForm>(() =>
    entries[0]
      ? toEditableForm(entries[0].name, entries[0].profile, entries[0].isActive)
      : toEditableForm(null, null, true),
  );
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const api = window.podcastStudioApi;
    if (!api?.getSpeechVoicePresets) return;
    api
      .getSpeechVoicePresets()
      .then((voices) => {
        if (Array.isArray(voices) && voices.length > 0) {
          setVoicePresets(voices);
        }
      })
      .catch(() => {
        // Giữ danh sách giọng mặc định nếu preload chưa phản hồi
      });
  }, []);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(({ name, profile }) => {
      return (
        name.toLowerCase().includes(q) ||
        (profile.InputValue1 || '').toLowerCase().includes(q) ||
        (profile.InputValue2 || '').toLowerCase().includes(q) ||
        (profile.Voice1 || '').toLowerCase().includes(q) ||
        (profile.Voice2 || '').toLowerCase().includes(q)
      );
    });
  }, [entries, searchQuery]);

  const handleSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setSearchQuery(event.target.value);
    },
    [],
  );

  const handleSelectProfile = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const targetName = event.currentTarget.dataset.profileName;
      if (!targetName) return;
      const found = entries.find((item) => item.name === targetName);
      if (!found) return;
      setIsCreatingNew(false);
      setSelectedName(found.name);
      setForm(toEditableForm(found.name, found.profile, found.isActive));
    },
    [entries],
  );

  const handleStartNew = useCallback(() => {
    setIsCreatingNew(true);
    setSelectedName(null);
    setForm(toEditableForm(null, null, entries.length === 0));
  }, [entries.length]);

  const handleDuplicateSelected = useCallback(() => {
    if (!form.name && !form.InputValue1) return;
    const baseName = form.name.trim() || 'Profile';
    let candidate = `${baseName} (bản sao)`;
    let counter = 2;
    const existingNames = new Set(entries.map((item) => item.name));
    while (existingNames.has(candidate)) {
      candidate = `${baseName} (bản sao ${counter})`;
      counter += 1;
    }

    setIsCreatingNew(true);
    setSelectedName(null);
    setForm((prev) => ({
      ...prev,
      originalName: null,
      name: candidate,
      setAsActive: false,
    }));
  }, [entries, form.InputValue1, form.name]);

  const handleFieldChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const field = event.currentTarget.dataset.field as
        | 'name'
        | 'InputValue1'
        | 'Voice1'
        | 'InputValue2'
        | 'Voice2'
        | 'scene'
        | 'sampleContext'
        | undefined;
      if (!field) return;
      const value = event.target.value;
      setForm((prev) => ({
        ...prev,
        [field]: value,
      }));
    },
    [],
  );

  const handleSetAsActiveCheckbox = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const checked = event.target.checked;
      setForm((prev) => ({
        ...prev,
        setAsActive: checked,
      }));
    },
    [],
  );

  const handleSave = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const api = window.podcastStudioApi;
      if (!api?.saveSpeechProfile) return;

      setIsSaving(true);
      try {
        const result = await api.saveSpeechProfile({
          name: form.name,
          originalName: isCreatingNew ? null : form.originalName,
          setAsActive: form.setAsActive,
          profile: {
            InputValue1: form.InputValue1,
            Voice1: form.Voice1,
            InputValue2: form.InputValue2,
            Voice2: form.Voice2,
            scene: form.scene,
            sampleContext: form.sampleContext,
          },
        });
        await onRefreshProfiles();
        const savedName = result.name || form.name.trim();
        setIsCreatingNew(false);
        setSelectedName(savedName);
        if (result.profile) {
          setForm(
            toEditableForm(
              savedName,
              result.profile,
              result.data?.activeProfileName === savedName,
            ),
          );
        }
        onNotify(`Đã lưu Speech Profile "${savedName}".`);
      } catch (error) {
        onNotify(
          error instanceof Error ? error.message : 'Không thể lưu Speech Profile.',
        );
      } finally {
        setIsSaving(false);
      }
    },
    [form, isCreatingNew, onNotify, onRefreshProfiles],
  );

  const handleSetActive = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.setActiveSpeechProfile || !selectedName) return;
    try {
      await api.setActiveSpeechProfile({ name: selectedName });
      await onRefreshProfiles();
      setForm((prev) => ({ ...prev, setAsActive: true }));
      onNotify(`Đã đặt "${selectedName}" làm Speech Profile mặc định.`);
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể đặt làm profile mặc định.',
      );
    }
  }, [onNotify, onRefreshProfiles, selectedName]);

  const handleDelete = useCallback(async () => {
    const api = window.podcastStudioApi;
    if (!api?.deleteSpeechProfile || !selectedName) return;
    if (!window.confirm(`Xoá Speech Profile "${selectedName}"?`)) return;

    try {
      const result = await api.deleteSpeechProfile({ name: selectedName });
      await onRefreshProfiles();
      const nextEntries = Object.entries(result.data?.profiles || {});
      if (nextEntries.length > 0) {
        const [nextName, nextProfile] = nextEntries[0];
        setIsCreatingNew(false);
        setSelectedName(nextName);
        setForm(
          toEditableForm(
            nextName,
            nextProfile,
            result.data?.activeProfileName === nextName,
          ),
        );
      } else {
        setIsCreatingNew(true);
        setSelectedName(null);
        setForm(toEditableForm(null, null, true));
      }
      onNotify(`Đã xoá Speech Profile "${selectedName}".`);
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể xoá Speech Profile.',
      );
    }
  }, [onNotify, onRefreshProfiles, selectedName]);

  const previewSpeaker1 = form.InputValue1.trim() || 'Speaker 1';
  const previewSpeaker2 = form.InputValue2.trim() || 'Speaker 2';

  return (
    <section className={styles.surface}>
      <datalist id="dps-gemini-voices-datalist">
        {voicePresets.map((voice) => (
          <option key={voice} value={voice} />
        ))}
      </datalist>

      <div className={styles.toolbar}>
        <div className={styles.toolbarTitle}>
          <Mic size={17} strokeWidth={1.8} className="dps-text-accent" />
          <span>Speech Profiles</span>
          <span className="dps-badge dps-badge-neutral dps-font-tabular">
            {entries.length} profile
          </span>
          {profilesData?.activeProfileName && entries.length > 0 && (
            <span className="dps-badge dps-badge-accent">
              Mặc định: {profilesData.activeProfileName}
            </span>
          )}
        </div>
        <div className={styles.toolbarActions}>
          <Button type="button" variant="primary" onClick={handleStartNew}>
            <Plus size={14} strokeWidth={1.8} />
            <span>Tạo Profile mới</span>
          </Button>
        </div>
      </div>

      <div className={styles.splitLayout}>
        <div className={styles.listPane}>
          <div className={styles.searchBox}>
            <input
              type="text"
              className="dps-input"
              value={searchQuery}
              onChange={handleSearchChange}
              placeholder="Tìm tên profile, nhân vật, giọng..."
            />
          </div>

          <div className={styles.profileList}>
            {filteredEntries.map(({ name, profile, source, isActive }) => {
              const updatedMeta = formatCompactUpdatedAt(profile.updatedAt);
              return (
                <button
                  key={name}
                  type="button"
                  data-profile-name={name}
                  onClick={handleSelectProfile}
                  className={`${styles.profileItem} ${
                    !isCreatingNew && selectedName === name
                      ? styles.profileItemActive
                      : ''
                  }`}
                >
                  <div className={styles.profileItemHeader}>
                    <span className={styles.profileItemTitle}>{name}</span>
                    {isActive && (
                      <span
                        className={`dps-badge dps-badge-accent ${styles.noWrapBadge}`}
                      >
                        Mặc định
                      </span>
                    )}
                  </div>
                  <div className={styles.profileItemMeta}>
                    <span className={styles.profileSpeakers}>
                      {profile.InputValue1 || '?'} ({profile.Voice1 || '?'}) •{' '}
                      {profile.InputValue2 || '?'} ({profile.Voice2 || '?'})
                    </span>
                    <span className={styles.metaRight}>
                      <span>{getSourceLabel(source)}</span>
                      {updatedMeta.label && (
                        <>
                          <span>·</span>
                          <span
                            className={styles.metaTime}
                            title={updatedMeta.fullTitle}
                          >
                            {updatedMeta.label}
                          </span>
                        </>
                      )}
                    </span>
                  </div>
                </button>
              );
            })}

            {filteredEntries.length === 0 && (
              <div className={styles.emptyPane}>
                <Mic size={24} strokeWidth={1.5} />
                <span>
                  {entries.length === 0
                    ? 'Chưa có Speech Profile nào. Hãy tạo profile cho cặp nhân vật của kênh bạn.'
                    : 'Không tìm thấy profile phù hợp.'}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className={styles.editorPane}>
          <form className={styles.formGrid} onSubmit={handleSave}>
            <div className={styles.headerRow}>
              <div className={`${styles.fieldGroup} ${styles.nameField}`}>
                <label className={styles.fieldLabel}>
                  {isCreatingNew ? 'Tên Profile mới' : 'Tên Profile'}
                </label>
                <input
                  type="text"
                  className="dps-input"
                  data-field="name"
                  value={form.name}
                  onChange={handleFieldChange}
                  placeholder="Ví dụ: Kênh Trung - Vương Lượng & Lý Minh"
                  required
                />
              </div>

              {!isCreatingNew && selectedName && (
                <div className={styles.footerActions}>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={handleDuplicateSelected}
                    title="Nhân bản profile này"
                  >
                    <Copy size={14} strokeWidth={1.8} />
                    <span>Nhân bản</span>
                  </Button>
                  {profilesData?.activeProfileName !== selectedName && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleSetActive}
                    >
                      <Star size={14} strokeWidth={1.8} />
                      <span>Đặt mặc định</span>
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div className={styles.fieldRow}>
              <div className={styles.speakerCard}>
                <div className={styles.speakerCardTitle}>Nhân vật 1 (Speaker 1)</div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>Tên trong kịch bản</label>
                  <input
                    type="text"
                    className="dps-input"
                    data-field="InputValue1"
                    value={form.InputValue1}
                    onChange={handleFieldChange}
                    placeholder="Ví dụ: 王亮 hoặc Minh"
                    required
                  />
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>Giọng đọc (Voice 1)</label>
                  <input
                    type="text"
                    list="dps-gemini-voices-datalist"
                    className="dps-input"
                    data-field="Voice1"
                    value={form.Voice1}
                    onChange={handleFieldChange}
                    placeholder="Charon"
                    required
                  />
                </div>
              </div>

              <div className={styles.speakerCard}>
                <div className={styles.speakerCardTitle}>Nhân vật 2 (Speaker 2)</div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>Tên trong kịch bản</label>
                  <input
                    type="text"
                    className="dps-input"
                    data-field="InputValue2"
                    value={form.InputValue2}
                    onChange={handleFieldChange}
                    placeholder="Ví dụ: 李明 hoặc Linh"
                    required
                  />
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>Giọng đọc (Voice 2)</label>
                  <input
                    type="text"
                    list="dps-gemini-voices-datalist"
                    className="dps-input"
                    data-field="Voice2"
                    value={form.Voice2}
                    onChange={handleFieldChange}
                    placeholder="Aoede"
                    required
                  />
                </div>
              </div>
            </div>

            <div className={styles.fieldRow}>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>Ngữ cảnh (Scene — tuỳ chọn)</label>
                <textarea
                  className={`dps-input ${styles.textArea}`}
                  data-field="scene"
                  value={form.scene}
                  onChange={handleFieldChange}
                  placeholder="Ví dụ: Cuộc trò chuyện podcast tự nhiên trong studio ấm cúng..."
                />
              </div>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel}>
                  Phong cách đọc (Sample Context — tuỳ chọn)
                </label>
                <textarea
                  className={`dps-input ${styles.textArea}`}
                  data-field="sampleContext"
                  value={form.sampleContext}
                  onChange={handleFieldChange}
                  placeholder="Ví dụ: Nhịp độ vừa phải, truyền cảm, ngắt nghỉ rõ ràng..."
                />
              </div>
            </div>

            <div className={styles.previewBox}>
              <div className={styles.fieldLabel}>
                Định dạng kịch bản khớp với Profile này
              </div>
              <div className={styles.previewLines}>
                {`${previewSpeaker1}: Xin chào mọi người đã quay trở lại.\n${previewSpeaker2}: Hôm nay chúng ta sẽ cùng bàn về chủ đề rất thú vị.`}
              </div>
              <span className={styles.fieldHint}>
                Tên nhân vật trước dấu hai chấm trong kịch bản phải khớp chính xác với Speaker 1 và Speaker 2 ở trên.
              </span>
            </div>

            {isCreatingNew && (
              <label className={styles.checkboxRow}>
                <input
                  type="checkbox"
                  checked={form.setAsActive}
                  onChange={handleSetAsActiveCheckbox}
                />
                <span>Đặt làm Speech Profile mặc định cho toàn studio</span>
              </label>
            )}

            <div className={styles.editorFooter}>
              <div>
                {!isCreatingNew && selectedName && (
                  <Button type="button" variant="danger" onClick={handleDelete}>
                    <Trash2 size={14} strokeWidth={1.8} />
                    <span>Xoá Profile</span>
                  </Button>
                )}
              </div>
              <Button type="submit" variant="primary" disabled={isSaving}>
                <Save size={14} strokeWidth={1.8} />
                <span>{isSaving ? 'Đang lưu...' : 'Lưu Speech Profile'}</span>
              </Button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
};
