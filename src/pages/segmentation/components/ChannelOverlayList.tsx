/**
 * Multi-channel overlay picker. Replaces the single-channel `<Select>`
 * with a checkbox-per-channel list so the user can layer several
 * channels on the canvas at once (additive composite — fluorescence
 * microscope behaviour).
 *
 * Each row also exposes:
 *   - a colour swatch that opens `ChannelColorDialog`
 *   - an inline rename input (double-click the name)
 *   - an opacity slider that scales the channel's contribution to the
 *     overlay (0% = hidden contribution, 100% = full intensity)
 *
 * The "● src" annotation is preserved so biologists still see which
 * channel is the segmentation source.
 */

import { useEffect, useState } from 'react';
import { Palette, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/useLanguage';
import { Checkbox } from '@/components/ui/checkbox';
import { Slider } from '@/components/ui/slider';
import { useImageDisplay } from '../contexts/ImageDisplayContext';
import { ChannelColorDialog } from './ChannelColorDialog';
import apiClient from '@/lib/api';
import { logger } from '@/lib/logger';
import { useQueryClient } from '@tanstack/react-query';
import type { VideoChannel } from '@/types';
import {
  setStaticChannelAnchors,
  clearStaticChannelAnchors,
} from '@/lib/staticFrameChannels';
import { clearProxyRanges } from '@/lib/playbackProxyWindow';

interface ChannelOverlayListProps {
  channels: VideoChannel[] | null | undefined;
  /** Video container Image id. Required for channel rename persistence;
   *  when absent the rename UI hides. */
  containerId?: string | null;
  /** The container's first frame id: the anchor for a static channel that
   *  covers every frame and so carries no `frameIds` of its own. */
  firstFrameId?: string | null;
}

const DEFAULT_CHANNEL_COLOR = '#FFFFFF';
const MAX_DISPLAY_NAME_LEN = 128;

export function ChannelOverlayList({
  channels,
  containerId,
  firstFrameId,
}: ChannelOverlayListProps) {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const {
    visibleChannels,
    channelColors,
    channelOpacities,
    toggleChannelVisibility,
    setVisibleChannels,
    setChannelCoverage,
    setChannelsSeeded,
    setProxyRangeMax,
    setChannelColor,
    seedChannelColors,
    setChannelOpacity,
    setChannel,
  } = useImageDisplay();

  // Once container metadata is in hand, seed the visible set + default
  // colours. The seed defaults to "show every channel" — a fresh open
  // of a 3-channel TIFF then renders all three composited, which is the
  // intuitive starting point. We also keep the legacy `channel`
  // (segmentation source) in sync so frame-data URL fallbacks work for
  // any code path still reading that single value.
  useEffect(() => {
    if (!channels || channels.length === 0) return;
    if (visibleChannels.length === 0) {
      setVisibleChannels(channels.map(c => c.name));
    }
    // Seed colours from container metadata. seedChannelColors fills only empty
    // slots and does NOT flag them as user edits, so a saved custom colour
    // survives even when this seed races ahead of the userId re-hydrate.
    seedChannelColors(
      Object.fromEntries(
        channels.map(c => [c.name, c.displayColor ?? DEFAULT_CHANNEL_COLOR])
      )
    );
    const seg = channels.find(c => c.isSegmentationSource)?.name;
    if (seg) setChannel(seg);
    // Frame coverage for PNG-backed channels added post-upload. Only channels
    // that cover a subset of frames carry `frameIds`; full-coverage channels
    // are absent from the map (= always shown). The canvas + prefetcher use
    // this to skip requesting a channel for frames it doesn't cover.
    const coverage: Record<string, string[]> = {};
    for (const c of channels) {
      // A SPARSE channel is never in the coverage map, even if a writer also
      // left `frameIds` on it. Coverage means "do not request this channel
      // here" — right for a channel the user added to a subset of frames,
      // wrong for one the microscope merely refreshed every N-th frame, where
      // every frame HAS an answer (the previous real frame's pixels) and
      // skipping is what left the gaps blank in the first place.
      if (c.sparseSource === true) continue;
      if (Array.isArray(c.frameIds) && c.frameIds.length > 0) {
        coverage[c.name] = c.frameIds;
      }
    }
    setChannelCoverage(coverage);
    // A channel the backend recorded as ONE image stamped onto every frame is
    // fetched and decoded once, not 299 times. Registered from the same list
    // and in the same pass as the coverage above, so the two derived views
    // cannot drift; the registry itself declines the aligned case.
    setStaticChannelAnchors(channels, firstFrameId);
    // One range for the whole container. The backend writes the same number to
    // every channel, so the first one that has it answers for all of them;
    // null until the first playback has caused any proxies to be built.
    const withRange = channels.find(c => typeof c.proxyRangeMax === 'number');
    setProxyRangeMax(withRange?.proxyRangeMax ?? null);
    // Last, so the canvas and prefetcher only stop waiting once everything
    // above is in the same commit.
    setChannelsSeeded(true);
    return () => {
      setChannelsSeeded(false);
      clearStaticChannelAnchors();
      // Ranges learned from headers describe THIS container's encodes.
      clearProxyRanges();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channels, firstFrameId]);

  const [editingColor, setEditingColor] = useState<string | null>(null);
  const [renamingChannel, setRenamingChannel] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameSubmitting, setRenameSubmitting] = useState(false);

  if (!channels || channels.length === 0) return null;

  // Commit a rename: builds the full channels array with the edited
  // displayName, calls the BE, and invalidates the cached image so the
  // gallery / video metadata refreshes. Rolls back the local state if
  // the BE rejects (e.g. validation error).
  const commitRename = async (channelName: string, newDisplay: string) => {
    if (!containerId) return;
    const trimmed = newDisplay.trim();
    const current = channels.find(c => c.name === channelName);
    const previous = current?.displayName ?? channelName;
    if (!trimmed || trimmed === previous) {
      setRenamingChannel(null);
      return;
    }
    if (trimmed.length > MAX_DISPLAY_NAME_LEN) {
      toast.error(
        t('editor.channels.renameTooLong', {
          defaultValue: 'Name too long (max 128 chars)',
        })
      );
      return;
    }
    setRenameSubmitting(true);
    try {
      // Spread the original channel so added-channel metadata (pngBacked +
      // frameIds coverage) survives the rename — rebuilding field-by-field
      // would silently strip them and make the whole video re-request the
      // channel on every frame.
      const updated = channels.map(c => ({
        ...c,
        displayName: c.name === channelName ? trimmed : c.displayName,
      }));
      await apiClient.updateImageChannels(containerId, updated);
      // Invalidate the video container query so the new displayName
      // flows back into this component's `channels` prop on next render.
      await queryClient.invalidateQueries({
        queryKey: ['video-frames', containerId],
      });
      await queryClient.invalidateQueries({
        queryKey: ['image', containerId],
      });
      setRenamingChannel(null);
    } catch (err) {
      logger.error('Failed to rename channel', err);
      // The channels may have changed under this page (the server then refuses
      // the whole list): show what the video has now.
      void queryClient.invalidateQueries({
        queryKey: ['video-frames', containerId],
      });
      toast.error(
        t('editor.channels.renameFailed', {
          defaultValue: 'Rename failed',
        })
      );
    } finally {
      setRenameSubmitting(false);
    }
  };

  return (
    <>
      <div className="space-y-3">
        {channels.map(ch => {
          const visible = visibleChannels.includes(ch.name);
          const color = channelColors[ch.name] ?? DEFAULT_CHANNEL_COLOR;
          const opacity = channelOpacities[ch.name] ?? 100;
          const isRenaming = renamingChannel === ch.name;
          return (
            <div key={ch.name} className="space-y-1 text-sm">
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={visible}
                  onCheckedChange={() => toggleChannelVisibility(ch.name)}
                  aria-label={t('editor.channels.toggleVisibility', {
                    defaultValue: 'Toggle channel',
                  })}
                />
                <button
                  type="button"
                  onClick={() => setEditingColor(ch.name)}
                  aria-label={t('editor.channels.editColor', {
                    defaultValue: 'Edit colour',
                  })}
                  title={t('editor.channels.editColor', {
                    defaultValue: 'Edit colour',
                  })}
                  className="relative inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-sm border border-gray-300 transition hover:ring-2 hover:ring-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-gray-600"
                  style={{ backgroundColor: color }}
                >
                  <Palette
                    className="h-3 w-3 mix-blend-difference text-white"
                    aria-hidden
                  />
                </button>
                {isRenaming ? (
                  <input
                    type="text"
                    value={renameValue}
                    autoFocus
                    maxLength={MAX_DISPLAY_NAME_LEN}
                    disabled={renameSubmitting}
                    onChange={e => setRenameValue(e.target.value)}
                    onBlur={() => commitRename(ch.name, renameValue)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') commitRename(ch.name, renameValue);
                      else if (e.key === 'Escape') setRenamingChannel(null);
                    }}
                    className="flex-1 min-w-0 bg-white dark:bg-gray-700 border border-blue-400 rounded px-1 py-0.5 text-sm text-gray-700 dark:text-gray-200"
                  />
                ) : (
                  <div className="group/name flex min-w-0 flex-1 items-center gap-1">
                    <button
                      type="button"
                      onDoubleClick={() => {
                        if (!containerId) return;
                        setRenameValue(ch.displayName ?? ch.name);
                        setRenamingChannel(ch.name);
                      }}
                      title={
                        containerId
                          ? String(
                              t('editor.channels.renameHint', {
                                defaultValue: 'Double-click to rename',
                              })
                            )
                          : undefined
                      }
                      className="min-w-0 flex-1 truncate rounded text-left text-gray-700 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-gray-300 dark:hover:text-gray-100"
                    >
                      {ch.displayName ?? ch.name}
                    </button>
                    {containerId && (
                      <button
                        type="button"
                        onClick={() => {
                          setRenameValue(ch.displayName ?? ch.name);
                          setRenamingChannel(ch.name);
                        }}
                        aria-label={String(t('common.rename'))}
                        title={String(t('common.rename'))}
                        className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-gray-400 opacity-0 transition hover:bg-gray-100 hover:text-gray-700 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/name:opacity-100 dark:hover:bg-gray-700 dark:hover:text-gray-200"
                      >
                        <Pencil className="h-3 w-3" aria-hidden />
                      </button>
                    )}
                  </div>
                )}
                {ch.isSegmentationSource && (
                  <span
                    className="text-[10px] text-muted-foreground flex-shrink-0"
                    title={t('editor.channelSwitcher.detectionSource', {
                      defaultValue: 'Segmentation source',
                    })}
                  >
                    ● src
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 pl-7">
                <Slider
                  className="flex-1"
                  min={0}
                  max={100}
                  step={1}
                  value={[opacity]}
                  onValueChange={v => setChannelOpacity(ch.name, v[0])}
                  disabled={!visible}
                  aria-label={t('editor.channels.opacity', {
                    defaultValue: 'Channel opacity',
                  })}
                />
                <span
                  className={`w-9 flex-shrink-0 text-right text-xs tabular-nums text-gray-500 dark:text-gray-400 ${
                    visible ? '' : 'opacity-50'
                  }`}
                >
                  {opacity}%
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {editingColor && (
        <ChannelColorDialog
          open
          channelName={
            channels.find(c => c.name === editingColor)?.displayName ??
            editingColor
          }
          initialColor={channelColors[editingColor] ?? DEFAULT_CHANNEL_COLOR}
          onConfirm={color => {
            setChannelColor(editingColor, color);
            setEditingColor(null);
          }}
          onClose={() => setEditingColor(null)}
        />
      )}
    </>
  );
}
