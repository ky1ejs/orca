import { X, ArrowUpRight } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import type { TaskStatus } from '../../graphql/__generated__/generated.js';
import { BlockedTag } from './BlockedTag.js';
import { TaskStatusBadge } from './TaskStatusBadge.js';
import { useNavigation } from '../../navigation/context.js';

interface TaskLinkRowProps {
  task: { id: string; displayId: string; title: string; status: TaskStatus; isBlocked: boolean };
  /** Give the title its own wrapping line at every width. */
  fullTitle?: boolean;
  /** Opens the linked task in its workspace when the list spans workspaces. */
  onBeforeOpen?: () => void;
