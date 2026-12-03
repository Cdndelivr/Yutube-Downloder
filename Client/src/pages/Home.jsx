import React, { useMemo, useState } from 'react';
import {
    Cloud,
    CloudDownload,
    Link as LinkIcon,
    ArrowRight,
    Clipboard,
    X,
    Film,
    Headphones,
    CheckCircle2,
    AlertCircle,
    Loader2,
    RotateCcw,
    Zap,
    ShieldCheck,
    HelpCircle,
    Gauge,
} from 'lucide-react';
import { API_BASE_URL, buildDownloadUrl } from '../utils/api';

function formatDuration(totalSeconds) {
    if (!totalSeconds || Number.isNaN(totalSeconds)) return null;
    const sec = Math.floor(totalSeconds);
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const rem = sec % 60;
    if (hrs > 0) {
        return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    }
    return `${mins}:${String(rem).padStart(2, '0')}`;
}

function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return null;
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) {
        return `${(mb / 1024).toFixed(2)} GB`;
    }
    return `${mb.toFixed(1)} MB`;
}

function getCodecRank(vcodec = '') {
    if (vcodec.startsWith('avc1')) return 3;
    if (vcodec.startsWith('vp9') || vcodec.startsWith('vp09')) return 2;
    if (vcodec.startsWith('av01')) return 1;
    return 0;
}

function getResolutionBadge(height) {
    if (!height) return null;
    if (height >= 4320) return { text: '8K', cls: 'bg-ink text-white' };
    if (height >= 2160) return { text: '4K', cls: 'bg-cloud text-white' };
    if (height >= 1440) return { text: '2K', cls: 'bg-sky-700 text-white' };
    if (height >= 1080) return { text: 'Full HD', cls: 'bg-sage text-white' };
    if (height >= 720) return { text: 'HD', cls: 'bg-emerald-700 text-white' };
    return null;
}

const QUALITY_SPECS = [
    {
        quality: '4K & 8K Ultra HD',
        fps: 'Up to 60fps',
        audio: 'With Sound',
        container: 'MP4 / MKV',
        note: 'High-definition 2160p and 4320p downloads with crisp video and clear audio.',
    },
    {
        quality: '1080p Full HD & 2K',
        fps: '60fps',
        audio: 'With Sound',
        container: 'MP4',
        note: 'Smooth 60fps playback prioritized automatically whenever available.',
    },
    {
        quality: '720p HD, 480p & 360p',
        fps: '30fps / 60fps',
        audio: 'With Sound',
        container: 'MP4',
        note: 'Lightweight files designed for fast mobile and desktop playback.',
    },
    {
        quality: 'Audio Only',
        fps: 'Up to 384 kbps',
        audio: 'Audio Track',
        container: 'M4A / WEBM',
        note: 'Save music, interviews, and podcasts directly as standalone audio files.',
    },
];

const FAQS = [
    {
        q: 'Do 1080p, 1440p, and 4K downloads include audio?',
        a: 'Yes. Every video resolution from 360p up to 4K and 8K includes both picture and audio together in one file.',
    },
    {
        q: 'Do I need an account or app to use YTStitch?',
        a: 'No. YTStitch works directly in your browser with no sign-up, no software installation, and no saved history.',
    },
    {
        q: 'Are 60fps YouTube videos supported?',
        a: 'Yes. When a video is uploaded in 60fps at 720p, 1080p, 1440p, or 4K, YTStitch automatically selects the smooth 60fps version.',
    },
    {
        q: 'Can I download audio only from a YouTube video?',
        a: 'Yes. Switch to the Audio Only tab after pasting your link to download standalone M4A or WebM audio tracks.',
    },
];

const Home = () => {
    const [url, setUrl] = useState('');
    const [loading, setLoading] = useState(false);
    const [loadingFormats, setLoadingFormats] = useState(false);
    const [error, setError] = useState('');
    const [previewData, setPreviewData] = useState(null);
    const [videoData, setVideoData] = useState(null);
    const [activeTab, setActiveTab] = useState('video');
    const [startedItag, setStartedItag] = useState(null);

    const handleFetch = async (e) => {
        if (e) e.preventDefault();
        const trimmed = url.trim();
        if (!trimmed) {
            setError('Please paste a YouTube video link first.');
            return;
        }

        setLoading(true);
        setLoadingFormats(true);
        setError('');
        setStartedItag(null);
        setVideoData(null);
        setPreviewData(null);

        // Show video thumbnail and title immediately while format options finish loading
        fetch(`${API_BASE_URL}/api/preview?url=${encodeURIComponent(trimmed)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((p) => {
                if (p && p.title) {
                    setPreviewData((prev) => prev || p);
                }
            })
            .catch(() => {});

        try {
            const response = await fetch(
                `${API_BASE_URL}/api/info?url=${encodeURIComponent(trimmed)}`
            );
            const data = await response.json();

            if (!response.ok) {
                setError(data.error || 'Could not load video options for this link.');
                setPreviewData(null);
                setVideoData(null);
                return;
            }

            setVideoData(data);
            setActiveTab('video');
        } catch {
            setError('Could not connect to the server. Please try again in a moment.');
            setPreviewData(null);
            setVideoData(null);
        } finally {
            setLoading(false);
            setLoadingFormats(false);
        }
    };

    const handlePaste = async () => {
        try {
            const text = await navigator.clipboard.readText();
            if (text) {
                setUrl(text);
                setError('');
            }
        } catch {
            setError('Clipboard access was blocked—please paste using Ctrl+V.');
        }
    };

    const handleReset = () => {
        setUrl('');
        setPreviewData(null);
        setVideoData(null);
        setError('');
        setStartedItag(null);
        setLoading(false);
        setLoadingFormats(false);
    };

    const { videoFormats, audioFormats } = useMemo(() => {
        if (!videoData || !Array.isArray(videoData.formats)) {
            return { videoFormats: [], audioFormats: [] };
        }

        const rawVideos = videoData.formats.filter((f) => f.hasVideo && f.height);
        const sortedVideos = [...rawVideos].sort((a, b) => {
            if ((b.height || 0) !== (a.height || 0)) {
                return (b.height || 0) - (a.height || 0);
            }
            const aHttps = a.protocol === 'https';
            const bHttps = b.protocol === 'https';
            if (aHttps !== bHttps) return aHttps ? -1 : 1;

            const aHighFps = (a.fps || 0) >= 50;
            const bHighFps = (b.fps || 0) >= 50;
            if (aHighFps !== bHighFps) return bHighFps ? 1 : -1;

            const aMuxed = a.hasVideo && a.hasAudio;
            const bMuxed = b.hasVideo && b.hasAudio;
            if (aMuxed !== bMuxed) return aMuxed ? -1 : 1;

            if (a.container === 'mp4' && b.container !== 'mp4') return -1;
            if (a.container !== 'mp4' && b.container === 'mp4') return 1;

            const codecDiff = getCodecRank(b.vcodec) - getCodecRank(a.vcodec);
            if (codecDiff !== 0) return codecDiff;

            return (b.fps || 0) - (a.fps || 0);
        });

        const uniqueVideos = [];
        const seenHeights = new Set();
        for (const f of sortedVideos) {
            if (!seenHeights.has(f.height)) {
                seenHeights.add(f.height);
                uniqueVideos.push(f);
            }
        }

        const rawAudios = videoData.formats.filter(
            (f) => !f.hasVideo && f.hasAudio && f.audioBitrate
        );
        const sortedAudios = [...rawAudios].sort((a, b) => {
            const aHttps = a.protocol === 'https';
            const bHttps = b.protocol === 'https';
            if (aHttps !== bHttps) return aHttps ? -1 : 1;

            const aDrc = String(a.itag || '').includes('-drc');
            const bDrc = String(b.itag || '').includes('-drc');
            if (aDrc !== bDrc) return aDrc ? 1 : -1;

            if (a.container === 'm4a' && b.container !== 'm4a') return -1;
            if (a.container !== 'm4a' && b.container === 'm4a') return 1;

            return (b.audioBitrate || 0) - (a.audioBitrate || 0);
        });

        const uniqueAudios = [];
        const seenAudioKeys = new Set();
        for (const f of sortedAudios) {
            const key = `${f.container}-${Math.round(f.audioBitrate / 10) * 10}`;
            if (!seenAudioKeys.has(key)) {
                seenAudioKeys.add(key);
                uniqueAudios.push(f);
            }
            if (uniqueAudios.length >= 4) break;
        }

        return { videoFormats: uniqueVideos, audioFormats: uniqueAudios };
    }, [videoData]);

    const activeCard = videoData || previewData;
    const durationText = formatDuration(videoData?.duration);

    const getStreamUrl = (format) =>
        buildDownloadUrl({
            url: url.trim(),
            itag: format.itag,
            title: activeCard?.title || 'video',
            quality: format.hasVideo
                ? format.qualityLabel
                : `${Math.round(format.audioBitrate || 128)}kbps`,
        });

    const handleDownloadTrigger = (itag) => {
        setStartedItag(itag);
        window.setTimeout(() => {
            setStartedItag((prev) => (prev === itag ? null : prev));
        }, 3000);
    };

    return (
        <div className="space-y-12">
            {/* Editorial Paper + Cloud Hero */}
            <section className="text-center max-w-2xl mx-auto space-y-3.5">
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white border border-paper-border text-xs font-medium text-ink-muted shadow-[0_1px_0_#e6dfd0]">
                    <Cloud size={14} className="text-cloud" />
                    <span>Free Online Video & Audio Downloader</span>
                </div>

                <h1 className="font-editorial text-4xl sm:text-5xl font-semibold tracking-tight text-ink leading-[1.12]">
                    Download YouTube videos in{' '}
                    <span className="text-cloud underline decoration-sky-300 decoration-2 underline-offset-4">
                        4K, 60fps & MP3
                    </span>
                    .
                </h1>

                <p className="text-sm sm:text-base text-ink-muted max-w-xl mx-auto leading-relaxed">
                    Paste any YouTube link below to download high-quality videos with sound or save
                    crisp audio files straight to your device—fast, free, and no sign-up.
                </p>
            </section>

            {/* Unified Paper-Cloud Search Bar */}
            <section aria-label="YouTube Link Input" className="max-w-3xl mx-auto">
                <form
                    onSubmit={handleFetch}
                    className="group bg-white rounded-2xl border border-paper-border shadow-[0_3px_0_#e6dfd0,0_20px_44px_-22px_rgba(2,132,199,0.22)] focus-within:border-cloud focus-within:ring-4 focus-within:ring-sky-500/12 transition-all duration-150 p-2 flex flex-col sm:flex-row sm:items-center gap-2"
                >
                    <div className="flex items-center flex-1 min-w-0 gap-2.5 pl-1.5">
                        <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-100 text-cloud flex items-center justify-center shrink-0">
                            <LinkIcon size={18} />
                        </div>
                        <input
                            type="url"
                            inputMode="url"
                            value={url}
                            onChange={(e) => {
                                setUrl(e.target.value);
                                if (error) setError('');
                            }}
                            placeholder="Paste a YouTube video or Shorts link..."
                            aria-label="YouTube URL"
                            className="w-full h-11 bg-transparent border-0 text-sm sm:text-base text-ink placeholder:text-ink-muted/60 focus:outline-none min-w-0"
                        />
                        {url && (
                            <button
                                type="button"
                                onClick={handleReset}
                                title="Clear link"
                                aria-label="Clear link"
                                className="p-2 rounded-xl text-ink-muted hover:text-ink hover:bg-paper-alt transition-colors shrink-0 cursor-pointer"
                            >
                                <X size={16} />
                            </button>
                        )}
                    </div>

                    <div className="flex items-center gap-2 sm:pl-2 sm:border-l sm:border-paper-border/80">
                        <button
                            type="button"
                            onClick={handlePaste}
                            className="h-11 px-3.5 rounded-xl bg-paper hover:bg-paper-alt border border-paper-border text-xs sm:text-sm font-semibold text-ink-muted hover:text-ink inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                            <Clipboard size={14} />
                            <span>Paste</span>
                        </button>

                        <button
                            type="submit"
                            disabled={loading}
                            className="flex-1 sm:flex-initial h-11 px-6 rounded-xl bg-cloud hover:bg-cloud-dark disabled:opacity-75 text-white font-semibold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-[0_2px_0_#075985] active:translate-y-[1px] transition-all duration-150 whitespace-nowrap cursor-pointer"
                        >
                            {loading ? (
                                <>
                                    <Loader2 size={18} className="animate-spin" />
                                    <span>Loading...</span>
                                </>
                            ) : (
                                <>
                                    <span>Get Video</span>
                                    <ArrowRight size={17} />
                                </>
                            )}
                        </button>
                    </div>
                </form>

                <p className="mt-2.5 text-center text-xs text-ink-muted">
                    Works with standard videos, 4K 60fps streams, and YouTube Shorts.
                </p>

                {error && (
                    <div
                        role="alert"
                        className="mt-3 flex items-start gap-2.5 p-3.5 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-800"
                    >
                        <AlertCircle size={18} className="shrink-0 mt-0.5 text-red-600" />
                        <span>{error}</span>
                    </div>
                )}
            </section>

            {/* Instant Preview + Download Options */}
            {activeCard && (
                <section
                    aria-label="Available Video and Audio Qualities"
                    className="paper-cloud-sheet rounded-3xl overflow-hidden animate-enter-60fps"
                >
                    <div className="p-5 sm:p-6 border-b border-dashed border-paper-border bg-[#fffdf9] flex flex-col sm:flex-row gap-5 items-start">
                        <div className="relative w-full sm:w-60 aspect-video rounded-2xl p-1 bg-white border border-paper-border shadow-[0_2px_0_#e6dfd0] shrink-0">
                            <div className="relative w-full h-full rounded-xl overflow-hidden bg-paper-alt">
                                <img
                                    src={activeCard.thumbnail}
                                    alt={activeCard.title}
                                    className="w-full h-full object-cover"
                                />
                                {durationText && (
                                    <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-lg bg-ink/85 text-white font-code text-[11px] font-medium">
                                        {durationText}
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className="flex-1 min-w-0 space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-sage text-xs font-semibold">
                                    {loadingFormats ? (
                                        <>
                                            <Loader2 size={13} className="animate-spin" />
                                            <span>Finding qualities...</span>
                                        </>
                                    ) : (
                                        <>
                                            <CheckCircle2 size={13} />
                                            <span>Ready to download</span>
                                        </>
                                    )}
                                </span>
                                {activeCard.channel && (
                                    <span className="px-2.5 py-0.5 rounded-full bg-paper border border-paper-border text-xs text-ink-muted font-medium truncate max-w-[220px]">
                                        {activeCard.channel}
                                    </span>
                                )}
                            </div>

                            <h2 className="font-editorial text-xl sm:text-2xl font-semibold text-ink leading-snug line-clamp-2">
                                {activeCard.title}
                            </h2>

                            <button
                                type="button"
                                onClick={handleReset}
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted hover:text-cloud transition-colors cursor-pointer"
                            >
                                <RotateCcw size={13} />
                                Try another link
                            </button>
                        </div>
                    </div>

                    {loadingFormats ? (
                        <div className="p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            {[1, 2, 3, 4].map((n) => (
                                <div
                                    key={n}
                                    className="paper-cloud-card rounded-2xl p-4 h-[74px] flex items-center justify-between animate-pulse"
                                >
                                    <div className="space-y-2">
                                        <div className="h-4 w-24 rounded bg-paper-alt" />
                                        <div className="h-3 w-36 rounded bg-paper-alt" />
                                    </div>
                                    <div className="h-9 w-24 rounded-xl bg-sky-50" />
                                </div>
                            ))}
                        </div>
                    ) : (
                        <>
                            {/* Tab Switcher */}
                            <div className="px-5 sm:px-6 pt-5 flex flex-wrap items-center justify-between gap-3">
                                <div className="inline-flex p-1 rounded-2xl bg-paper-alt border border-paper-border">
                                    <button
                                        type="button"
                                        onClick={() => setActiveTab('video')}
                                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors duration-150 cursor-pointer ${
                                            activeTab === 'video'
                                                ? 'bg-white text-ink border border-paper-border shadow-[0_1px_0_#e1d9c9]'
                                                : 'text-ink-muted hover:text-ink border border-transparent'
                                        }`}
                                    >
                                        <Film size={15} className={activeTab === 'video' ? 'text-cloud' : ''} />
                                        <span>Video + Audio</span>
                                        <span className="font-code text-[11px] px-1.5 py-0.5 rounded-md bg-sky-50 text-cloud-dark">
                                            {videoFormats.length}
                                        </span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setActiveTab('audio')}
                                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors duration-150 cursor-pointer ${
                                            activeTab === 'audio'
                                                ? 'bg-white text-ink border border-paper-border shadow-[0_1px_0_#e1d9c9]'
                                                : 'text-ink-muted hover:text-ink border border-transparent'
                                        }`}
                                    >
                                        <Headphones
                                            size={15}
                                            className={activeTab === 'audio' ? 'text-cloud' : ''}
                                        />
                                        <span>Audio Only</span>
                                        <span className="font-code text-[11px] px-1.5 py-0.5 rounded-md bg-sky-50 text-cloud-dark">
                                            {audioFormats.length}
                                        </span>
                                    </button>
                                </div>

                                <span className="text-xs text-ink-muted">
                                    All video downloads include sound
                                </span>
                            </div>

                            {/* Quality Cards */}
                            <div className="p-5 sm:p-6">
                                {activeTab === 'video' &&
                                    (videoFormats.length > 0 ? (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                            {videoFormats.map((format) => {
                                                const badge = getResolutionBadge(format.height);
                                                const isMuxed = format.hasVideo && format.hasAudio;
                                                const outputExt =
                                                    isMuxed || format.container === 'mp4'
                                                        ? 'MP4'
                                                        : 'MKV';
                                                const sizeText = formatBytes(format.contentLength);
                                                const isStarting = startedItag === format.itag;

                                                return (
                                                    <div
                                                        key={format.itag}
                                                        className="paper-cloud-card rounded-2xl p-4 flex items-center justify-between gap-3 hover:border-sky-300"
                                                    >
                                                        <div className="min-w-0 space-y-1">
                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <span className="font-code text-base font-semibold text-ink">
                                                                    {format.qualityLabel}
                                                                </span>
                                                                {badge && (
                                                                    <span
                                                                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${badge.cls}`}
                                                                    >
                                                                        {badge.text}
                                                                    </span>
                                                                )}
                                                                {format.fps >= 50 && (
                                                                    <span className="px-1.5 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-[11px] font-code font-semibold text-cloud-dark">
                                                                        {Math.round(format.fps)}fps
                                                                    </span>
                                                                )}
                                                            </div>

                                                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
                                                                <span className="font-code font-semibold text-ink/80">
                                                                    {outputExt}
                                                                </span>
                                                                <span>•</span>
                                                                <span>Video & Audio</span>
                                                                {sizeText && (
                                                                    <>
                                                                        <span>•</span>
                                                                        <span className="font-code">
                                                                            {format.sizeExact ? '' : '~'}
                                                                            {sizeText}
                                                                        </span>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </div>

                                                        <a
                                                            href={getStreamUrl(format)}
                                                            onClick={() => handleDownloadTrigger(format.itag)}
                                                            className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors duration-150 ${
                                                                isStarting
                                                                    ? 'bg-sage border border-sage text-white shadow-[0_2px_0_#14532d]'
                                                                    : 'bg-sky-50 text-cloud-dark border border-sky-200 hover:bg-cloud hover:text-white hover:border-cloud shadow-[0_2px_0_#bae6fd] hover:shadow-[0_2px_0_#075985]'
                                                            }`}
                                                        >
                                                            <CloudDownload size={15} />
                                                            <span>
                                                                {isStarting ? 'Starting...' : 'Download'}
                                                            </span>
                                                        </a>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <div className="py-10 text-center text-sm text-ink-muted">
                                            No video formats were found for this link.
                                        </div>
                                    ))}

                                {activeTab === 'audio' &&
                                    (audioFormats.length > 0 ? (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                            {audioFormats.map((format, idx) => {
                                                const tierLabel =
                                                    idx === 0
                                                        ? 'Best Quality'
                                                        : idx === 1
                                                          ? 'High Quality'
                                                          : idx === 2
                                                            ? 'Standard'
                                                            : 'Compact';
                                                const sizeText = formatBytes(format.contentLength);
                                                const isStarting = startedItag === format.itag;

                                                return (
                                                    <div
                                                        key={format.itag}
                                                        className="paper-cloud-card rounded-2xl p-4 flex items-center justify-between gap-3 hover:border-sky-300"
                                                    >
                                                        <div className="min-w-0 space-y-1">
                                                            <div className="flex items-center gap-2">
                                                                <span className="font-semibold text-base text-ink">
                                                                    {tierLabel}
                                                                </span>
                                                                <span className="font-code text-[11px] px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-cloud-dark">
                                                                    {Math.round(format.audioBitrate)} kbps
                                                                </span>
                                                            </div>

                                                            <div className="flex items-center gap-2 text-xs text-ink-muted">
                                                                <span className="font-code uppercase font-semibold text-ink/80">
                                                                    {format.container || 'm4a'}
                                                                </span>
                                                                <span>•</span>
                                                                <span>Audio Only</span>
                                                                {sizeText && (
                                                                    <>
                                                                        <span>•</span>
                                                                        <span className="font-code">
                                                                            {format.sizeExact ? '' : '~'}
                                                                            {sizeText}
                                                                        </span>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </div>

                                                        <a
                                                            href={getStreamUrl(format)}
                                                            onClick={() => handleDownloadTrigger(format.itag)}
                                                            className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-colors duration-150 ${
                                                                isStarting
                                                                    ? 'bg-sage border border-sage text-white shadow-[0_2px_0_#14532d]'
                                                                    : 'bg-sky-50 text-cloud-dark border border-sky-200 hover:bg-cloud hover:text-white hover:border-cloud shadow-[0_2px_0_#bae6fd] hover:shadow-[0_2px_0_#075985]'
                                                            }`}
                                                        >
                                                            <CloudDownload size={15} />
                                                            <span>
                                                                {isStarting ? 'Starting...' : 'Download'}
                                                            </span>
                                                        </a>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <div className="py-10 text-center text-sm text-ink-muted">
                                            No audio formats were found for this link.
                                        </div>
                                    ))}
                            </div>
                        </>
                    )}
                </section>
            )}

            {/* How It Works */}
            <section id="how-it-works" aria-labelledby="how-heading" className="space-y-4">
                <h2 id="how-heading" className="font-editorial text-2xl font-semibold text-ink">
                    How it works
                </h2>

                <ol className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {[
                        {
                            icon: Zap,
                            step: '01',
                            title: 'Paste any YouTube link',
                            desc: 'Copy a YouTube video or Shorts URL and paste it into the box above.',
                        },
                        {
                            icon: CloudDownload,
                            step: '02',
                            title: 'Choose quality or audio',
                            desc: 'Pick any available resolution up to 4K 60fps or switch to Audio Only.',
                        },
                        {
                            icon: ShieldCheck,
                            step: '03',
                            title: 'Download straight away',
                            desc: 'Save directly to your device with full sound and no account required.',
                        },
                    ].map((item) => {
                        const Icon = item.icon;
                        return (
                            <li key={item.step} className="paper-cloud-card rounded-2xl p-5 space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <div className="w-9 h-9 rounded-xl bg-sky-50 border border-sky-200 text-cloud flex items-center justify-center">
                                        <Icon size={18} />
                                    </div>
                                    <span className="font-code text-xs font-semibold text-ink-muted">
                                        STEP {item.step}
                                    </span>
                                </div>
                                <h3 className="font-bold text-sm text-ink">{item.title}</h3>
                                <p className="text-xs text-ink-muted leading-relaxed">{item.desc}</p>
                            </li>
                        );
                    })}
                </ol>
            </section>

            {/* Supported Formats */}
            <section id="supported-qualities" aria-labelledby="specs-heading" className="space-y-4">
                <div className="flex items-center gap-2">
                    <Gauge size={18} className="text-cloud" />
                    <h2 id="specs-heading" className="font-editorial text-2xl font-semibold text-ink">
                        Supported video & audio formats
                    </h2>
                </div>

                <div className="paper-cloud-sheet rounded-2xl overflow-hidden divide-y divide-dashed divide-paper-border">
                    {QUALITY_SPECS.map((spec) => (
                        <article
                            key={spec.quality}
                            className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        >
                            <div className="space-y-0.5">
                                <h3 className="font-bold text-sm text-ink">{spec.quality}</h3>
                                <p className="text-xs text-ink-muted">{spec.note}</p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <span className="font-code text-[11px] px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200 text-cloud-dark font-semibold">
                                    {spec.fps}
                                </span>
                                <span className="font-code text-[11px] px-2.5 py-1 rounded-full bg-paper border border-paper-border text-ink-muted">
                                    {spec.container}
                                </span>
                                <span className="font-code text-[11px] px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-sage font-semibold">
                                    {spec.audio}
                                </span>
                            </div>
                        </article>
                    ))}
                </div>
            </section>

            {/* Frequently Asked Questions */}
            <section id="faq" aria-labelledby="faq-heading" className="space-y-4">
                <div className="flex items-center gap-2">
                    <HelpCircle size={18} className="text-cloud" />
                    <h2 id="faq-heading" className="font-editorial text-2xl font-semibold text-ink">
                        Frequently asked questions
                    </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {FAQS.map((item) => (
                        <article key={item.q} className="paper-cloud-card rounded-2xl p-5 space-y-2">
                            <h3 className="font-bold text-sm text-ink leading-snug">{item.q}</h3>
                            <p className="text-xs text-ink-muted leading-relaxed">{item.a}</p>
                        </article>
                    ))}
                </div>
            </section>
        </div>
    );
};

export default Home;
