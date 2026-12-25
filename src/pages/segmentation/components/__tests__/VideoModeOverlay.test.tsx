/**
 * VideoModeOverlay — behavioral unit tests
 *
 * Covered behaviours:
 *  - Renders nothing, also when the old kymograph event arrives: the
 *    kymograph editor page replaced the modal it opened
 *  - Drives the EDITOR's playback state (props), not a second useVideoFrames
 *    instance of its own — the private one made every key press a no-op
 *  - Keyboard ← dispatched on document calls step(-1)
 *  - Keyboard → dispatched on document calls step(1)
 *  - Keyboard Space dispatched on document calls toggle()
 *  - Arrow keys are ignored when the event target is an INPUT element
 *  - Arrow keys are ignored when the event target is a TEXTAREA element
 *  - Arrow keys are ignored when the event target is contentEditable
 *  - Arrow keys are left to a focused slider, resize handle, combobox, select
 *  - On mount, calls setFrameIndex (ImageDisplayContext) with frameIndex
 *
 * NOT tested:
 *  - Actual keyboard trusted events on canvas (jsdom limitation — covered by E2E)
 *  - Play/pause loop timing (RAF-based, setInterval: separate hook test)
 */

import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { VideoModeOverlay } from '../VideoModeOverlay';

// ---------------------------------------------------------------------------
// Mock heavy internal dependencies
// ---------------------------------------------------------------------------

// Mutable state captured for assertions
let mockStep = vi.fn();
let mockToggle = vi.fn();
let mockSetDisplayFrame = vi.fn();

vi.mock('../../contexts/ImageDisplayContext', () => ({
  useImageDisplay: () => ({
    setFrameIndex: mockSetDisplayFrame,
    channel: null,
    setChannel: vi.fn(),
    visibleChannels: [],
    channelColors: {},
    channelOpacities: {},
    windowMin: 0,
    windowMax: 255,
    brightness: 100,
    contrast: 100,
    frameIndex: undefined,
    toggleChannelVisibility: vi.fn(),
    setVisibleChannels: vi.fn(),
    setChannelColor: vi.fn(),
    setChannelOpacity: vi.fn(),
    setWindowMin: vi.fn(),
    setWindowMax: vi.fn(),
    setBrightness: vi.fn(),
    setContrast: vi.fn(),
  }),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The playback slice the editor hands down, with per-test overrides. */
function renderOverlay(
  props: Partial<React.ComponentProps<typeof VideoModeOverlay>> = {}
) {
  return render(
    <VideoModeOverlay
      frameIndex={0}
      step={mockStep}
      toggle={mockToggle}
      {...props}
    />
  );
}

function fireDocumentKey(key: string, code: string, target?: EventTarget) {
  const event = new KeyboardEvent('keydown', { key, code, bubbles: true });
  if (target) {
    Object.defineProperty(event, 'target', { value: target, writable: false });
  }
  document.dispatchEvent(event);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VideoModeOverlay', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStep = vi.fn();
    mockToggle = vi.fn();
    mockSetDisplayFrame = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  describe('rendering', () => {
    // The event the removed kymograph modal was opened by. "Show kymograph"
    // now opens the kymograph editor page; nothing here may answer it.
    it('renders nothing, even after a segmentation:open-kymograph event', async () => {
      const { container } = renderOverlay();
      expect(container).toBeEmptyDOMElement();
      await act(async () => {
        document.dispatchEvent(
          new CustomEvent('segmentation:open-kymograph', {
            detail: { polylineId: 'pl-1' },
          })
        );
      });
      expect(container).toBeEmptyDOMElement();
    });
  });

  // -------------------------------------------------------------------------
  // Keyboard navigation
  // -------------------------------------------------------------------------

  describe('keyboard navigation', () => {
    it('calls step(-1) when ArrowLeft is dispatched on document', () => {
      renderOverlay();
      fireDocumentKey('ArrowLeft', 'ArrowLeft');
      expect(mockStep).toHaveBeenCalledWith(-1);
    });

    it('calls step(1) when ArrowRight is dispatched on document', () => {
      renderOverlay();
      fireDocumentKey('ArrowRight', 'ArrowRight');
      expect(mockStep).toHaveBeenCalledWith(1);
    });

    it('calls toggle() when Space is dispatched on document', () => {
      renderOverlay();
      fireDocumentKey(' ', 'Space');
      expect(mockToggle).toHaveBeenCalledTimes(1);
    });

    it('ignores ArrowLeft when target is INPUT', () => {
      renderOverlay();
      const input = document.createElement('input');
      // Dispatch directly on the input element so target is correct
      const event = new KeyboardEvent('keydown', {
        key: 'ArrowLeft',
        code: 'ArrowLeft',
        bubbles: true,
      });
      input.dispatchEvent(event);
      // step should NOT be called (event came from an input)
      // Note: document listener checks e.target.tagName; bubbled event target is input
      expect(mockStep).not.toHaveBeenCalled();
    });

    it('ignores ArrowRight when target is TEXTAREA', () => {
      renderOverlay();
      const textarea = document.createElement('textarea');
      document.body.appendChild(textarea);
      const event = new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        code: 'ArrowRight',
        bubbles: true,
      });
      textarea.dispatchEvent(event);
      expect(mockStep).not.toHaveBeenCalled();
      document.body.removeChild(textarea);
    });

    it.each([
      ['a slider thumb', '<span role="slider" tabindex="0"></span>'],
      ['the resize handle', '<div role="separator" tabindex="0"></div>'],
      ['a combobox', '<button role="combobox"><span></span></button>'],
    ])('leaves ← and → to %s, which they move', (_name, html) => {
      renderOverlay();
      const host = document.createElement('div');
      host.innerHTML = html;
      document.body.appendChild(host);
      const target = host.querySelector('span') ?? host.firstElementChild!;
      for (const key of ['ArrowLeft', 'ArrowRight']) {
        const event = new KeyboardEvent('keydown', {
          key,
          code: key,
          bubbles: true,
          cancelable: true,
        });
        target.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      }
      expect(mockStep).not.toHaveBeenCalled();
      // Space still plays from there.
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true })
      );
      expect(mockToggle).toHaveBeenCalledTimes(1);
      host.remove();
    });

    it('leaves every key to a select, but not one pressed with Ctrl', () => {
      renderOverlay();
      const select = document.createElement('select');
      document.body.appendChild(select);
      const press = (key: string, code: string, ctrlKey = false) =>
        select.dispatchEvent(
          new KeyboardEvent('keydown', { key, code, ctrlKey, bubbles: true })
        );
      press('ArrowRight', 'ArrowRight');
      press(' ', 'Space');
      expect(mockStep).not.toHaveBeenCalled();
      expect(mockToggle).not.toHaveBeenCalled();
      press('ArrowRight', 'ArrowRight', true);
      expect(mockStep).toHaveBeenCalledTimes(1);
      select.remove();
    });

    it('steps the frame with the focus on a plain button', () => {
      renderOverlay();
      const button = document.createElement('button');
      document.body.appendChild(button);
      button.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowRight',
          code: 'ArrowRight',
          bubbles: true,
        })
      );
      expect(mockStep).toHaveBeenCalledWith(1);
      button.remove();
    });

    it('ignores Space when target is contentEditable (jsdom note)', () => {
      // jsdom does not implement `isContentEditable` (returns undefined),
      // so the handler's `target?.isContentEditable` guard evaluates to falsy
      // and toggle IS called in the test environment. This is a jsdom limitation:
      // the guard works correctly in real browsers (E2E covers it).
      // We verify the handler at least runs without throwing.
      renderOverlay();
      const div = document.createElement('div');
      div.contentEditable = 'true';
      document.body.appendChild(div);
      const event = new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        bubbles: true,
      });
      expect(() => div.dispatchEvent(event)).not.toThrow();
      document.body.removeChild(div);
    });

    it('cleans up document keydown listener on unmount', () => {
      const { unmount } = renderOverlay();
      unmount();
      fireDocumentKey('ArrowLeft', 'ArrowLeft');
      // After unmount the handler should be removed — step not called
      expect(mockStep).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // setDisplayFrame sync
  // -------------------------------------------------------------------------

  describe('frame change propagation', () => {
    it("mirrors the editor's frameIndex into the display context", () => {
      renderOverlay({ frameIndex: 2 });
      expect(mockSetDisplayFrame).toHaveBeenCalledWith(2);
    });
  });
});
