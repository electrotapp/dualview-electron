import { useRef, useState, useCallback, useEffect, useMemo } from 'react'
import { useProjectStore } from '../../stores/projectStore'
import { useTimelineStore } from '../../stores/timelineStore'
import { usePlaybackStore } from '../../stores/playbackStore'
import { useMediaStore } from '../../stores/mediaStore'
import { cn } from '../../lib/utils'
import { useSyncedZoom } from '../../hooks/useSyncedZoom'
import { useOptimizedClipSync } from '../../hooks/useOptimizedVideoSync'
import { useDropZone } from '../../hooks/useDropZone'
import { Upload, Maximize2, Minimize2 } from 'lucide-react'

interface VideoBounds {
  left: number
  top: number
  width: number
  height: number
}

/**
 * SliderComparison - Performant video comparison slider
 *
 * Uses overflow:hidden technique instead of clipPath for better performance.
 * Based on: https://gist.github.com/CodeMyUI/34f82e50cde3c10fbf09e37a6fbf2fa5
 */
function clampToVisible(value: number, lo: number, hi: number, size: number): number {
  if (hi > lo) return Math.min(Math.max(value, lo), hi)
  return Math.min(Math.max(value, 0), size)
}

export function SliderComparison() {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoARef = useRef<HTMLVideoElement>(null)
  const videoBRef = useRef<HTMLVideoElement>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [videoBounds, setVideoBounds] = useState<VideoBounds | null>(null)
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 })
  const [isFullscreen, setIsFullscreen] = useState(false)

  const { sliderPosition, setSliderPosition, sliderOrientation, hideSlider, toggleHideSlider, imageFitMode, setImageFitMode, setPan } = useProjectStore()
  const { tracks } = useTimelineStore()
  const { currentTime } = usePlaybackStore()
  const { getFile } = useMediaStore()
  const { zoom, panX, panY, resetZoom, getTransformStyle, containerProps } = useSyncedZoom()
  const dropZoneA = useDropZone({ trackType: 'a' })
  const dropZoneB = useDropZone({ trackType: 'b' })

  const imgARef = useRef<HTMLImageElement>(null)
  const imgBRef = useRef<HTMLImageElement>(null)
  // Latest visible-image rect (viewport px), read by the drag handlers so the
  // divider can be clamped at drag time without re-clamping during panning.
  const visibleRef = useRef({ left: 0, top: 0, right: 0, bottom: 0 })

  // Get tracks
  const trackA = tracks.find(t => t.type === 'a')
  const trackB = tracks.find(t => t.type === 'b')

  // Get first clip for display (always show something)
  const firstClipA = trackA?.clips[0] || null
  const firstClipB = trackB?.clips[0] || null

  // Find clip that contains current time for proper sync
  const activeClipA = useMemo(() => {
    if (!trackA) return null
    return trackA.clips.find(c => currentTime >= c.startTime && currentTime < c.endTime) || null
  }, [trackA, currentTime])

  const activeClipB = useMemo(() => {
    if (!trackB) return null
    return trackB.clips.find(c => currentTime >= c.startTime && currentTime < c.endTime) || null
  }, [trackB, currentTime])

  // Use active clip's media for display (clip at current time), fallback to first clip
  const displayClipA = activeClipA || firstClipA
  const displayClipB = activeClipB || firstClipB
  const rawMediaA = displayClipA ? getFile(displayClipA.mediaId) : null
  const rawMediaB = displayClipB ? getFile(displayClipB.mediaId) : null
  const mediaA = rawMediaA?.type === 'video' || rawMediaA?.type === 'image' ? rawMediaA : null
  const mediaB = rawMediaB?.type === 'video' || rawMediaB?.type === 'image' ? rawMediaB : null

  // Use optimized clip-aware video sync (native playback with drift correction)
  useOptimizedClipSync(videoARef, activeClipA || firstClipA)
  useOptimizedClipSync(videoBRef, activeClipB || firstClipB)

  // Calculate video bounds within container (accounting for object-contain)
  const calculateVideoBounds = useCallback(() => {
    const container = containerRef.current
    const videoA = videoARef.current
    const videoB = videoBRef.current

    if (!container) return

    const containerWidth = container.clientWidth
    const containerHeight = container.clientHeight
    setContainerSize({ width: containerWidth, height: containerHeight })

    // Get video dimensions - prefer actual video element dimensions, then media metadata
    // Use whichever video/media is available (A takes priority)
    let videoWidth = 0
    let videoHeight = 0

    // Try video A first
    if (videoA && videoA.videoWidth > 0) {
      videoWidth = videoA.videoWidth
      videoHeight = videoA.videoHeight
    } else if (mediaA?.width && mediaA?.height) {
      videoWidth = mediaA.width
      videoHeight = mediaA.height
    }
    // Fall back to video B if A not available
    else if (videoB && videoB.videoWidth > 0) {
      videoWidth = videoB.videoWidth
      videoHeight = videoB.videoHeight
    } else if (mediaB?.width && mediaB?.height) {
      videoWidth = mediaB.width
      videoHeight = mediaB.height
    }

    // If still no dimensions, use container aspect (neutral fallback)
    if (videoWidth === 0 || videoHeight === 0) {
      videoWidth = containerWidth
      videoHeight = containerHeight
    }

    const containerAspect = containerWidth / containerHeight
    const videoAspect = videoWidth / videoHeight

    let renderedWidth: number
    let renderedHeight: number

    if (videoAspect > containerAspect) {
      // Video is wider - letterbox top/bottom
      renderedWidth = containerWidth
      renderedHeight = containerWidth / videoAspect
    } else {
      // Video is taller - letterbox left/right
      renderedHeight = containerHeight
      renderedWidth = containerHeight * videoAspect
    }

    const left = (containerWidth - renderedWidth) / 2
    const top = (containerHeight - renderedHeight) / 2

    setVideoBounds({ left, top, width: renderedWidth, height: renderedHeight })
  }, [mediaA?.width, mediaA?.height, mediaB?.width, mediaB?.height])

  // Recalculate bounds on resize and when video loads
  useEffect(() => {
    calculateVideoBounds()

    // Use ResizeObserver for container size changes (timeline/sidebar toggle)
    const container = containerRef.current
    if (container) {
      const resizeObserver = new ResizeObserver(() => {
        calculateVideoBounds()
      })
      resizeObserver.observe(container)
      return () => resizeObserver.disconnect()
    }
  }, [calculateVideoBounds])

  // Recalculate when video metadata loads
  useEffect(() => {
    const videoA = videoARef.current
    const videoB = videoBRef.current

    const handleLoadedMetadata = () => calculateVideoBounds()

    videoA?.addEventListener('loadedmetadata', handleLoadedMetadata)
    videoB?.addEventListener('loadedmetadata', handleLoadedMetadata)

    return () => {
      videoA?.removeEventListener('loadedmetadata', handleLoadedMetadata)
      videoB?.removeEventListener('loadedmetadata', handleLoadedMetadata)
    }
  }, [calculateVideoBounds, mediaA, mediaB])

  // Handle touch events for mobile support
  const handleTouchMove = useCallback(
    (e: TouchEvent) => {
      if (!containerRef.current) return
      e.preventDefault()

      const touch = e.touches[0]
      const rect = containerRef.current.getBoundingClientRect()
      const v = visibleRef.current
      const position =
        sliderOrientation === 'vertical'
          ? (clampToVisible(touch.clientX - rect.left, v.left, v.right, rect.width) / rect.width) * 100
          : (clampToVisible(touch.clientY - rect.top, v.top, v.bottom, rect.height) / rect.height) * 100

      setSliderPosition(Math.max(0, Math.min(100, position)))
    },
    [sliderOrientation, setSliderPosition]
  )

  const handleMouseMove = useCallback(
    (e: MouseEvent | React.MouseEvent) => {
      if (!containerRef.current) return

      const rect = containerRef.current.getBoundingClientRect()
      const v = visibleRef.current
      const position =
        sliderOrientation === 'vertical'
          ? (clampToVisible(e.clientX - rect.left, v.left, v.right, rect.width) / rect.width) * 100
          : (clampToVisible(e.clientY - rect.top, v.top, v.bottom, rect.height) / rect.height) * 100

      setSliderPosition(Math.max(0, Math.min(100, position)))
    },
    [sliderOrientation, setSliderPosition]
  )

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation() // don't also start a pan
    setIsDragging(true)
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
  }

  useEffect(() => {
    const handleMouseUp = () => setIsDragging(false)
    const handleTouchEnd = () => setIsDragging(false)
    const handleMove = (e: MouseEvent) => {
      if (isDragging) handleMouseMove(e)
    }
    const handleTouch = (e: TouchEvent) => {
      if (isDragging) handleTouchMove(e)
    }

    window.addEventListener('mouseup', handleMouseUp)
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('touchend', handleTouchEnd)
    window.addEventListener('touchmove', handleTouch, { passive: false })

    return () => {
      window.removeEventListener('mouseup', handleMouseUp)
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('touchend', handleTouchEnd)
      window.removeEventListener('touchmove', handleTouch)
    }
  }, [isDragging, handleMouseMove, handleTouchMove])

  const isVertical = sliderOrientation === 'vertical'
  const transformStyle = getTransformStyle()

  // Scaling strategy for images/videos of differing dimensions.
  const objectFit: React.CSSProperties['objectFit'] =
    imageFitMode === 'fill' ? 'cover' : imageFitMode === 'stretch' ? 'fill' : 'contain'

  // Fullscreen the slider view (HTML Fullscreen API; works in the browser and
  // inside the Electron shell).
  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current
    if (!el) return
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen()
      } else {
        await el.requestFullscreen()
      }
    } catch (err) {
      console.warn('Fullscreen not available:', err)
    }
  }, [])

  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === containerRef.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  // Keyboard shortcut to toggle slider visibility (H key) and fullscreen (F key)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return
      }
      if (e.key === 'h' || e.key === 'H') {
        e.preventDefault()
        toggleHideSlider()
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        toggleFullscreen()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [toggleHideSlider, toggleFullscreen])

  const viewW = containerSize.width || 1
  const viewH = containerSize.height || 1
  const cx = viewW / 2
  const cy = viewH / 2

  // The media box at 100% zoom. 'fit' letterboxes inside the viewport; 'fill'
  // and 'stretch' use the whole viewport so the media actually fills it — this
  // is what makes the Scale (Fit/Fill/Stretch) buttons take effect.
  const mediaRect = videoBounds
    ? imageFitMode === 'fit'
      ? videoBounds
      : { left: 0, top: 0, width: viewW, height: viewH }
    : null

  // Screen-space rect of the media at the current zoom/pan (mirrors the CSS
  // transform: screen = center + zoom * (point - center) + pan).
  const zoomedLeft = mediaRect ? cx + zoom * (mediaRect.left - cx) + panX : 0
  const zoomedTop = mediaRect ? cy + zoom * (mediaRect.top - cy) + panY : 0
  const zoomedW = mediaRect ? zoom * mediaRect.width : viewW
  const zoomedH = mediaRect ? zoom * mediaRect.height : viewH

  // Visible portion of the media, clamped to the viewport (pan-aware; used for
  // clamping the divider while dragging).
  const visLeft = Math.max(0, zoomedLeft)
  const visTop = Math.max(0, zoomedTop)
  const visRight = Math.min(viewW, zoomedLeft + zoomedW)
  const visBottom = Math.min(viewH, zoomedTop + zoomedH)

  // Zoomed image area ignoring pan. The divider's extent is derived from this so
  // panning never slides the handle along its own axis.
  const framedLeft = mediaRect ? cx + zoom * (mediaRect.left - cx) : 0
  const framedTop = mediaRect ? cy + zoom * (mediaRect.top - cy) : 0
  const frameLeft = Math.max(0, framedLeft)
  const frameTop = Math.max(0, framedTop)
  const frameRight = Math.min(viewW, framedLeft + zoomedW)
  const frameBottom = Math.min(viewH, framedTop + zoomedH)

  // Keep the latest visible rect for the drag handlers.
  visibleRef.current = { left: visLeft, top: visTop, right: visRight, bottom: visBottom }

  // The divider is anchored in screen space. It must NOT be re-clamped to the
  // moving visible area during panning (that dragged the divider along with the
  // image). It is clamped at drag time and when zoom/fit changes (effect below).
  const effectiveFraction = sliderPosition / 100

  // Screen-space clip for layer A, aligned to the clamped divider.
  const clipInset = isVertical
    ? `inset(0 ${100 - effectiveFraction * 100}% 0 0)`
    : `inset(0 0 ${100 - effectiveFraction * 100}% 0)`
  const clipPathStyle: React.CSSProperties = {
    clipPath: clipInset,
    WebkitClipPath: clipInset,
  }

  // Media box style shared by both layers (identical position/size).
  const stageMediaStyle = mediaRect
    ? {
        position: 'absolute' as const,
        left: mediaRect.left,
        top: mediaRect.top,
        width: mediaRect.width,
        height: mediaRect.height,
      }
    : {}

  // Vertical scrollbar geometry — shown only when the zoomed media is taller
  // than the viewport. Maps the pan range to the scroll thumb.
  const hasVerticalOverflow = viewH > 0 && zoomedH > viewH + 0.5
  const baseTop = mediaRect ? cy + zoom * (mediaRect.top - cy) : 0
  const panTopLimit = -baseTop
  const panBottomLimit = viewH - baseTop - zoomedH
  const panSpan = panTopLimit - panBottomLimit
  const scrollFraction = panSpan > 0
    ? Math.min(1, Math.max(0, (panTopLimit - panY) / panSpan))
    : 0
  const thumbHeightPx = hasVerticalOverflow ? Math.max(24, (viewH / zoomedH) * viewH) : 0
  const thumbTopPx = hasVerticalOverflow ? scrollFraction * (viewH - thumbHeightPx) : 0

  // Re-clamp the divider into the visible image area when the zoom level or fit
  // mode changes — but deliberately not while panning.
  useEffect(() => {
    const v = visibleRef.current
    const frac = sliderPosition / 100
    let next = frac
    if (isVertical) {
      if (v.right > v.left) next = Math.min(Math.max(frac * viewW, v.left), v.right) / viewW
    } else if (v.bottom > v.top) {
      next = Math.min(Math.max(frac * viewH, v.top), v.bottom) / viewH
    }
    const nextPos = Math.max(0, Math.min(100, next * 100))
    if (Math.abs(nextPos - sliderPosition) > 0.01) setSliderPosition(nextPos)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, imageFitMode, sliderOrientation])

  const [isScrollDragging, setIsScrollDragging] = useState(false)
  const scrollTrackRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isScrollDragging) return
    const onMove = (ev: MouseEvent) => {
      const track = scrollTrackRef.current
      if (!track || panSpan <= 0) return
      const rect = track.getBoundingClientRect()
      const thumbH = Math.max(24, (viewH / zoomedH) * rect.height)
      const usable = Math.max(1, rect.height - thumbH)
      const frac = Math.min(1, Math.max(0, (ev.clientY - rect.top - thumbH / 2) / usable))
      const nextPanY = panTopLimit - frac * panSpan
      setPan(panX, nextPanY)
    }
    const onUp = () => setIsScrollDragging(false)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [isScrollDragging, panSpan, panTopLimit, panX, setPan, viewH, zoomedH])

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full bg-black overflow-hidden select-none"
      onWheel={containerProps.onWheel}
      onMouseDown={containerProps.onMouseDown}
      onMouseMove={containerProps.onMouseMove}
      onMouseUp={containerProps.onMouseUp}
      onMouseLeave={containerProps.onMouseLeave}
    >
      {/* Zoom indicator (IMG-002) */}
      {zoom > 1 && (
        <div className="absolute top-4 right-16 z-20 bg-black/70 backdrop-blur-sm px-3 py-1 flex items-center gap-2">
          <span className="text-xs text-text-primary font-medium">{Math.round(zoom * 100)}%</span>
          <button
            onClick={(e) => { e.stopPropagation(); resetZoom() }}
            className="text-[10px] text-text-muted hover:text-text-primary"
          >
            Reset
          </button>
        </div>
      )}

      {/* Video B (background layer) - full size */}
      {/* Show mediaB, or mediaA with low opacity if only A is uploaded */}
      {videoBounds && (
        <div
          className="absolute inset-0"
          style={{ opacity: mediaB ? 1 : (mediaA ? 0.3 : 1) }}
        >
          <div className="absolute inset-0" style={transformStyle}>
            <div style={stageMediaStyle}>
              {(mediaB || mediaA) ? (
                (mediaB || mediaA)!.type === 'video' ? (
                  <video
                    ref={videoBRef}
                    src={(mediaB || mediaA)!.url}
                    className="w-full h-full"
                    style={{ objectFit }}
                    data-track="b"
                    muted
                    playsInline
                  />
                ) : (
                  <img
                    ref={imgBRef}
                    src={(mediaB || mediaA)!.url}
                    className="w-full h-full"
                    style={{ objectFit }}
                    alt="B"
                    data-track="b"
                    draggable={false}
                  />
                )
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Video A (clipped layer) - uses overflow:hidden for performance */}
      {/* Show mediaA, or mediaB with low opacity if only B is uploaded */}
      {videoBounds && (
        <div
          className="absolute inset-0"
          style={{
            ...clipPathStyle,
            opacity: mediaA ? 1 : (mediaB ? 0.3 : 1),
          }}
        >
          {/* Full-viewport wrapper (clipped in screen space above) containing the
              same transform as layer B, so A and B stay pixel-aligned at every
              zoom/pan level and the wipe covers the zoomed content. */}
          <div className="absolute inset-0" style={transformStyle}>
            <div style={stageMediaStyle}>
              {(mediaA || mediaB) ? (
                (mediaA || mediaB)!.type === 'video' ? (
                  <video
                    ref={videoARef}
                    src={(mediaA || mediaB)!.url}
                    className="w-full h-full"
                    style={{ objectFit }}
                    data-track="a"
                    muted
                    playsInline
                  />
                ) : (
                  <img
                    ref={imgARef}
                    src={(mediaA || mediaB)!.url}
                    className="w-full h-full"
                    style={{ objectFit }}
                    alt="A"
                    data-track="a"
                    draggable={false}
                  />
                )
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Hidden file inputs for click-to-upload (supports multiple files) */}
      <input
        ref={dropZoneA.fileInputRef}
        type="file"
        accept="video/*,image/*,audio/*,.glb,.gltf"
        multiple
        className="hidden"
        onChange={dropZoneA.handleFileInputChange}
      />
      <input
        ref={dropZoneB.fileInputRef}
        type="file"
        accept="video/*,image/*,audio/*,.glb,.gltf"
        multiple
        className="hidden"
        onChange={dropZoneB.handleFileInputChange}
      />

      {/* Drop zones - shown when no media or dragging */}
      {(!mediaA || !mediaB || dropZoneA.isDragOver || dropZoneB.isDragOver) && (
        <div className="absolute inset-0 flex z-30 pointer-events-none">
          {/* Drop zone A (left half) - Bold empty state */}
          <div
            className={cn(
              "flex-1 flex flex-col items-center justify-center transition-all duration-300 pointer-events-auto relative overflow-hidden",
              !mediaA && "bg-surface",
              dropZoneA.isDragOver && "bg-accent/15 ring-2 ring-inset ring-accent"
            )}
            {...dropZoneA.dropZoneProps}
          >
            {(!mediaA || dropZoneA.isDragOver) && (
              <div className={cn(
                "flex flex-col items-center gap-4 text-center relative z-10",
                dropZoneA.isDragOver ? "text-accent scale-105" : "text-text-muted"
              )}>
                {/* Large A badge */}
                <div className={cn(
                  "w-16 h-16 flex items-center justify-center transition-all duration-300",
                  dropZoneA.isDragOver
                    ? "bg-accent text-white"
                    : "bg-accent/10 border border-accent/20"
                )}>
                  <span className={cn("text-2xl font-bold", dropZoneA.isDragOver ? "text-white" : "text-accent")}>A</span>
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); dropZoneA.openFileDialog() }}
                  className={cn(
                    "p-4 border border-dashed transition-all duration-200 group",
                    dropZoneA.isDragOver
                      ? "border-accent bg-accent/10"
                      : "border-text-muted/20 hover:border-accent/50"
                  )}
                >
                  <Upload className={cn(
                    "w-8 h-8 transition-transform",
                    dropZoneA.isDragOver ? "animate-bounce text-accent" : "group-hover:scale-105"
                  )} />
                </button>
                <div className="space-y-1">
                  <span className="text-base font-semibold block">
                    {mediaA ? "Replace Media A" : "Drop Media A"}
                  </span>
                  {!mediaA && (
                    <span className="text-sm text-text-muted/60 block">Before / Original</span>
                  )}
                  {!mediaA && (
                    <span className="text-xs text-text-muted/40 block mt-2">
                      Video, Image, or Audio
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Divider line */}
          {!mediaA && !mediaB && (
            <div className="w-px bg-border/50 relative">
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 bg-background border border-border flex items-center justify-center">
                <span className="text-xs text-text-muted">VS</span>
              </div>
            </div>
          )}

          {/* Drop zone B (right half) - Bold empty state */}
          <div
            className={cn(
              "flex-1 flex flex-col items-center justify-center transition-all duration-300 pointer-events-auto relative overflow-hidden",
              !mediaB && "bg-surface/90",
              dropZoneB.isDragOver && "bg-secondary/15 ring-2 ring-inset ring-secondary"
            )}
            {...dropZoneB.dropZoneProps}
          >
            {(!mediaB || dropZoneB.isDragOver) && (
              <div className={cn(
                "flex flex-col items-center gap-4 text-center relative z-10",
                dropZoneB.isDragOver ? "text-secondary scale-105" : "text-text-muted"
              )}>
                {/* Large B badge */}
                <div className={cn(
                  "w-16 h-16 flex items-center justify-center transition-all duration-300",
                  dropZoneB.isDragOver
                    ? "bg-secondary text-black"
                    : "bg-secondary/10 border border-secondary/20"
                )}>
                  <span className={cn("text-2xl font-bold", dropZoneB.isDragOver ? "text-black" : "text-secondary")}>B</span>
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); dropZoneB.openFileDialog() }}
                  className={cn(
                    "p-4 border border-dashed transition-all duration-200 group",
                    dropZoneB.isDragOver
                      ? "border-secondary bg-secondary/10"
                      : "border-text-muted/20 hover:border-secondary/50"
                  )}
                >
                  <Upload className={cn(
                    "w-8 h-8 transition-transform",
                    dropZoneB.isDragOver ? "animate-bounce text-secondary" : "group-hover:scale-105"
                  )} />
                </button>
                <div className="space-y-1">
                  <span className="text-base font-semibold block">
                    {mediaB ? "Replace Media B" : "Drop Media B"}
                  </span>
                  {!mediaB && (
                    <span className="text-sm text-text-muted/60 block">After / Modified</span>
                  )}
                  {!mediaB && (
                    <span className="text-xs text-text-muted/40 block mt-2">
                      Video, Image, or Audio
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Upload buttons when media exists (shown in corners) */}
      {mediaA && mediaB && !dropZoneA.isDragOver && !dropZoneB.isDragOver && (
        <>
          {/* Upload button A (top-left) */}
          <button
            onClick={(e) => { e.stopPropagation(); dropZoneA.openFileDialog() }}
            className="absolute top-16 left-4 z-20 p-2 bg-black/60 hover:bg-accent/80 rounded-lg transition-colors group"
            title="Replace Media A"
          >
            <Upload className="w-5 h-5 text-white group-hover:scale-110 transition-transform" />
          </button>

          {/* Upload button B (top-right) */}
          <button
            onClick={(e) => { e.stopPropagation(); dropZoneB.openFileDialog() }}
            className="absolute top-16 right-4 z-20 p-2 bg-black/60 hover:bg-secondary/80 rounded-lg transition-colors group"
            title="Replace Media B"
          >
            <Upload className="w-5 h-5 text-white group-hover:scale-110 transition-transform" />
          </button>
        </>
      )}

      {/* Fullscreen toggle for the slider view */}
      <button
        onClick={(e) => { e.stopPropagation(); toggleFullscreen() }}
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute top-4 right-4 z-20 p-2 bg-black/60 hover:bg-white/20 rounded-lg transition-colors"
        title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
      >
        {isFullscreen
          ? <Minimize2 className="w-5 h-5 text-white" />
          : <Maximize2 className="w-5 h-5 text-white" />}
      </button>

      {/* A/B badges when media is loaded */}
      {mediaA && mediaB && videoBounds && (
        <>
          <div className="absolute bottom-4 left-4 z-20 px-2 py-0.5 bg-accent/80 text-white text-xs font-semibold">
            A
          </div>
          <div className="absolute bottom-4 right-4 z-20 px-2 py-0.5 bg-secondary/80 text-black text-xs font-semibold">
            B
          </div>
        </>
      )}

      {/* Scaling control for media of differing dimensions/aspect ratios */}
      {mediaA && mediaB && videoBounds && (
        <div className="absolute top-4 left-4 z-20 flex items-center gap-1 bg-black/70 backdrop-blur-sm px-1.5 py-1">
          <span className="text-[10px] text-text-muted px-1">Scale</span>
          {(['fit', 'fill', 'stretch'] as const).map((mode) => (
            <button
              key={mode}
              onClick={(e) => { e.stopPropagation(); setImageFitMode(mode) }}
              className={cn(
                'px-2 py-0.5 text-[10px] font-medium transition-colors',
                imageFitMode === mode ? 'bg-accent text-white' : 'text-text-muted hover:text-text-primary'
              )}
              title={
                mode === 'fit'
                  ? 'Fit: show the whole image (letterbox)'
                  : mode === 'fill'
                    ? 'Fill: cover the frame, cropping overflow'
                    : 'Stretch: fill the frame (may distort aspect ratio)'
              }
            >
              {mode === 'fit' ? 'Fit' : mode === 'fill' ? 'Fill' : 'Stretch'}
            </button>
          ))}
        </div>
      )}

      {/* Slider handle - spans the full viewport so it tracks the zoomed content */}
      {videoBounds && !hideSlider && (
        <div
          className={cn(
            'absolute bg-lime-400 shadow-lg z-10',
            isVertical ? 'w-0.5 cursor-ew-resize' : 'h-0.5 cursor-ns-resize'
          )}
          style={
            isVertical
              ? {
                  left: effectiveFraction * viewW,
                  top: frameTop,
                  height: Math.max(0, frameBottom - frameTop),
                  transform: 'translateX(-50%)',
                }
              : {
                  top: effectiveFraction * viewH,
                  left: frameLeft,
                  width: Math.max(0, frameRight - frameLeft),
                  transform: 'translateY(-50%)',
                }
          }
          onMouseDown={handleMouseDown}
          onTouchStart={handleTouchStart}
        >
          {/* Handle grip - compact but easy to drag */}
          <div
            className={cn(
              'absolute bg-lime-400 shadow-md flex items-center justify-center cursor-grab active:cursor-grabbing rounded-sm',
              isVertical
                ? 'w-3 h-8 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2'
                : 'w-8 h-3 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2'
            )}
          >
            <div className={cn('flex gap-px', isVertical ? 'flex-row' : 'flex-col')}>
              <div className="w-px h-3 bg-black/30" />
              <div className="w-px h-3 bg-black/30" />
            </div>
          </div>
        </div>
      )}

      {/* Vertical scrollbar — visible when the zoomed image is taller than the
          viewport; drag to pan vertically. Hidden over the dropzone overlay. */}
      {hasVerticalOverflow && mediaA && mediaB && !dropZoneA.isDragOver && !dropZoneB.isDragOver && (
        <div
          ref={scrollTrackRef}
          className="absolute top-2 right-1 bottom-2 w-2.5 z-20 bg-white/10 hover:bg-white/15 transition-colors"
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); setIsScrollDragging(true) }}
          onWheel={containerProps.onWheel}
        >
          <div
            className={cn('w-full bg-white/50 hover:bg-white/70', isScrollDragging ? 'cursor-grabbing' : 'cursor-grab')}
            style={{ height: thumbHeightPx, transform: `translateY(${thumbTopPx}px)` }}
          />
        </div>
      )}

    </div>
  )
}
