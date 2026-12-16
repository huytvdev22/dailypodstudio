import React from 'react';
import {
  Bell,
  Braces,
  Captions,
  CheckCircle2,
  Code2,
  Eye,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  GitBranch,
  Headphones,
  ImagePlus,
  Layers,
  MessageSquare,
  Play,
  Repeat,
  Save,
  Scissors,
  Send,
  ShieldCheck,
  StickyNote,
  UserCheck,
  Volume2,
} from 'lucide-react';

interface BlockTypeIconProps {
  type: string;
  size?: number;
  strokeWidth?: number;
}

/**
 * Icon đại diện dùng chung cho từng loại block trên Canvas Card, Palette và Inspector.
 */
export const BlockTypeIcon: React.FC<BlockTypeIconProps> = ({
  type,
  size = 12,
  strokeWidth = 2,
}) => {
  switch (type) {
    case 'flow.start':
      return <Play size={size} strokeWidth={strokeWidth} />;
    case 'flow.variable':
      return <Braces size={size} strokeWidth={strokeWidth} />;
    case 'flow.template':
      return <FileText size={size} strokeWidth={strokeWidth} />;
    case 'flow.evaluate':
      return <Code2 size={size} strokeWidth={strokeWidth} />;
    case 'flow.condition':
      return <GitBranch size={size} strokeWidth={strokeWidth} />;
    case 'flow.for-each':
      return <Repeat size={size} strokeWidth={strokeWidth} />;
    case 'flow.collect':
      return <Layers size={size} strokeWidth={strokeWidth} />;
    case 'flow.human-review':
      return <UserCheck size={size} strokeWidth={strokeWidth} />;
    case 'flow.display':
      return <Eye size={size} strokeWidth={strokeWidth} />;
    case 'flow.notify':
      return <Bell size={size} strokeWidth={strokeWidth} />;
    case 'flow.note':
      return <StickyNote size={size} strokeWidth={strokeWidth} />;
    case 'flow.json-extract':
      return <Braces size={size} strokeWidth={strokeWidth} />;
    case 'flow.file-read':
      return <FolderOpen size={size} strokeWidth={strokeWidth} />;
    case 'flow.file-write':
      return <Save size={size} strokeWidth={strokeWidth} />;
    case 'flow.speaker-split':
      return <Scissors size={size} strokeWidth={strokeWidth} />;
    case 'podcast.scenario':
      return <FileText size={size} strokeWidth={strokeWidth} />;
    case 'podcast.send-prompt':
      return <Send size={size} strokeWidth={strokeWidth} />;
    case 'podcast.chat-session':
      return <MessageSquare size={size} strokeWidth={strokeWidth} />;
    case 'podcast.script-split':
      return <Scissors size={size} strokeWidth={strokeWidth} />;
    case 'podcast.subtitle-merge':
      return <Captions size={size} strokeWidth={strokeWidth} />;
    case 'podcast.json-to-srt':
      return <FileCode2 size={size} strokeWidth={strokeWidth} />;
    case 'podcast.capcut-parser':
      return <Film size={size} strokeWidth={strokeWidth} />;
    case 'podcast.srt-validate':
      return <ShieldCheck size={size} strokeWidth={strokeWidth} />;
    case 'podcast.timestamp-review':
      return <Headphones size={size} strokeWidth={strokeWidth} />;
    case 'podcast.tts-chunk':
      return <Volume2 size={size} strokeWidth={strokeWidth} />;
    case 'podcast.image-generate':
      return <ImagePlus size={size} strokeWidth={strokeWidth} />;
    default:
      return <CheckCircle2 size={size} strokeWidth={strokeWidth} />;
  }
};
