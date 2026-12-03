const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const ytDlpExec = require('yt-dlp-exec');
const ffmpegPath = require('ffmpeg-static');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const DEFAULT_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36';
const DEFAULT_REFERER = 'https://www.youtube.com/';

// Parallel range-chunk settings to bypass YouTube's single-stream throttling
const INITIAL_CHUNK_SIZE = 512 * 1024; // 512 KB first chunk for instant Time-To-First-Byte
const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB per parallel range request thereafter
const CHUNK_CONCURRENCY = 6; // 6 concurrent range connections per stream

// In-memory cache for fast metadata lookup (no video data is ever stored on disk)
const metadataCache = new Map();
const CACHE_TTL = 30 * 60 * 1000; // 30 minutes

// Short-lived internal loopback stream registry for FFmpeg live muxing
const internalStreams = new Map();

function isValidYouTubeUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
        const parsed = new URL(rawUrl);
        const host = parsed.hostname.toLowerCase();
        return (
            host === 'youtube.com' ||
            host.endsWith('.youtube.com') ||
            host === 'youtu.be'
        );
    } catch {
        return false;
    }
}

function getYtDlpBaseFlags() {
    return {
        jsRuntimes: `node:${process.execPath}`,
        remoteComponents: 'ejs:github',
        noWarnings: true,
        noCallHome: true,
        noPlaylist: true,
    };
}

function hasRealVideo(f) {
    return Boolean(f && f.vcodec && f.vcodec !== 'none');
}

function hasRealAudio(f) {
    return Boolean(f && f.acodec && f.acodec !== 'none');
}

function isHttpsDirect(f) {
    return f && f.protocol === 'https';
}

function sanitizeFilename(name) {
    return (
        (name || 'video')
            .replace(/[<>:"/\\|?*]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .substring(0, 150) || 'video'
    );
}

function getMimeType(ext) {
    switch (ext) {
        case 'mp4':
            return 'video/mp4';
        case 'webm':
            return 'video/webm';
        case 'm4a':
            return 'audio/mp4';
        case 'mp3':
            return 'audio/mpeg';
        case 'opus':
        case 'ogg':
            return 'audio/ogg';
        case 'mkv':
        default:
            return 'video/x-matroska';
    }
}

function decodeToken(token) {
    const normalized = token.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const base64 = normalized + '='.repeat(padLength);
    const decodedString = Buffer.from(base64, 'base64').toString('utf-8');
    return JSON.parse(decodedString);
}

async function getCachedMetadata(url) {
    if (metadataCache.has(url)) {
        const cached = metadataCache.get(url);
        if (Date.now() - cached.timestamp < CACHE_TTL) {
            return cached.data;
        }
    }

    const data = await ytDlpExec(url, {
        ...getYtDlpBaseFlags(),
        dumpSingleJson: true,
    });

    const usableCount = (data.formats || []).filter(
        (f) => (hasRealVideo(f) || hasRealAudio(f)) && f.url
    ).length;

    if (usableCount > 1) {
        metadataCache.set(url, { data, timestamp: Date.now() });
    }
    return data;
}

function pickBestAudioFormat(formats, preferM4a) {
    const audioFormats = formats.filter(
        (f) => !hasRealVideo(f) && hasRealAudio(f) && f.url
    );
    if (audioFormats.length === 0) return null;

    const scored = [...audioFormats].sort((a, b) => {
        const aHttps = isHttpsDirect(a);
        const bHttps = isHttpsDirect(b);
        if (aHttps !== bHttps) return aHttps ? -1 : 1;

        if (preferM4a) {
            const aIsM4a = a.ext === 'm4a' || (a.acodec || '').startsWith('mp4a');
            const bIsM4a = b.ext === 'm4a' || (b.acodec || '').startsWith('mp4a');
            if (aIsM4a !== bIsM4a) return aIsM4a ? -1 : 1;
        }

        const aDrc = String(a.format_id || '').includes('-drc');
        const bDrc = String(b.format_id || '').includes('-drc');
        if (aDrc !== bDrc) return aDrc ? 1 : -1;

        return (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0);
    });

    return scored[0];
}

function getFormatFetchHeaders(format) {
    const rawHeaders = (format && format.http_headers) || {};
    const headers = {};
    for (const [k, v] of Object.entries(rawHeaders)) {
        headers[k] = v;
    }
    if (!headers['User-Agent'] && !headers['user-agent']) {
        headers['User-Agent'] = DEFAULT_USER_AGENT;
    }
    if (!headers.Referer && !headers.referer) {
        headers.Referer = DEFAULT_REFERER;
    }
    return headers;
}

function buildFfmpegHeaderArgs(format) {
    const headers = getFormatFetchHeaders(format);
    const userAgent = headers['User-Agent'] || DEFAULT_USER_AGENT;
    const headerLines = Object.entries(headers)
        .filter(([key]) => key.toLowerCase() !== 'user-agent')
        .map(([key, value]) => `${key}: ${value}`);

    const isHls =
        (format && String(format.protocol || '').includes('m3u8')) ||
        (format && String(format.url || '').includes('.m3u8'));

    const args = [];
    if (!isHls) {
        args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
    }
    args.push('-user_agent', userAgent);

    if (headerLines.length > 0) {
        args.push('-headers', `${headerLines.join('\r\n')}\r\n`);
    }

    return args;
}

function writeBufferWithBackpressure(res, buffer) {
    return new Promise((resolve, reject) => {
        if (res.writableEnded || res.destroyed) {
            return resolve(false);
        }
        const onError = (err) => {
            cleanup();
            reject(err);
        };
        const onClose = () => {
            cleanup();
            resolve(false);
        };
        const onDrain = () => {
            cleanup();
            resolve(true);
        };
        const cleanup = () => {
            res.off('error', onError);
            res.off('close', onClose);
            res.off('drain', onDrain);
        };

        res.once('error', onError);
        res.once('close', onClose);

        const canContinue = res.write(buffer);
        if (canContinue) {
            cleanup();
            resolve(true);
        } else {
            res.once('drain', onDrain);
        }
    });
}

function parseContentRangeTotal(contentRange) {
    if (!contentRange) return null;
    const match = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
    return match ? Number(match[1]) : null;
}

function parseRequestRange(rangeHeader) {
    if (!rangeHeader) return null;
    const match = String(rangeHeader).match(/bytes=(\d+)-(\d*)/i);
    if (!match) return null;
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : null;
    if (Number.isNaN(start) || (end !== null && (Number.isNaN(end) || end < start))) {
        return null;
    }
    return { start, end };
}

/**
 * Stream an HTTPS media URL using bounded parallel HTTP Range chunks
 * to bypass YouTube's single-connection throttling while using minimal RAM and zero disk.
 */
async function streamRangeChunkedUrl(
    targetUrl,
    baseHeaders,
    req,
    res,
    extraHeaders = {},
    { advertiseRanges = true } = {}
) {
    const abortController = new AbortController();
    let aborted = false;

    const handleAbort = () => {
        aborted = true;
        abortController.abort();
    };
    req.on('close', handleAbort);

    const requestedRange = parseRequestRange(req.headers.range);
    const startOffset = requestedRange ? requestedRange.start : 0;
    const firstEnd = requestedRange && requestedRange.end !== null
        ? Math.min(requestedRange.end, startOffset + INITIAL_CHUNK_SIZE - 1)
        : startOffset + INITIAL_CHUNK_SIZE - 1;

    try {
        const firstResp = await fetch(targetUrl, {
            headers: {
                ...baseHeaders,
                Range: `bytes=${startOffset}-${firstEnd}`,
            },
            signal: abortController.signal,
        });

        if (!firstResp.ok && firstResp.status !== 206) {
            if (!res.headersSent) {
                res.status(firstResp.status || 502).send('Upstream stream error');
            }
            return;
        }

        // Fallback if upstream ignores Range and returns 200 OK
        if (firstResp.status === 200) {
            for (const [k, v] of Object.entries(extraHeaders)) {
                res.setHeader(k, v);
            }
            const len = firstResp.headers.get('content-length');
            if (len) res.setHeader('Content-Length', len);
            res.status(200);
            if (firstResp.body) {
                const readable = Readable.fromWeb(firstResp.body);
                readable.on('error', () => {
                    if (!res.writableEnded) res.end();
                });
                readable.pipe(res);
            } else {
                res.end();
            }
            return;
        }

        const totalSize = parseContentRangeTotal(firstResp.headers.get('content-range'));

        const finalEnd = totalSize
            ? requestedRange && requestedRange.end !== null
                ? Math.min(requestedRange.end, totalSize - 1)
                : totalSize - 1
            : null;

        for (const [k, v] of Object.entries(extraHeaders)) {
            res.setHeader(k, v);
        }
        if (advertiseRanges) {
            res.setHeader('Accept-Ranges', 'bytes');
        }

        if (totalSize && finalEnd !== null) {
            const responseLen = finalEnd - startOffset + 1;
            res.setHeader('Content-Length', String(responseLen));
            if (requestedRange) {
                res.setHeader('Content-Range', `bytes ${startOffset}-${finalEnd}/${totalSize}`);
                res.status(206);
            } else {
                res.status(200);
            }
        } else {
            res.status(requestedRange ? 206 : 200);
        }

        // Stream the initial chunk immediately packet-by-packet instead of buffering in memory
        let firstBytesWritten = 0;
        if (firstResp.body) {
            for await (const piece of Readable.fromWeb(firstResp.body)) {
                if (aborted) return;
                const buf = Buffer.isBuffer(piece) ? piece : Buffer.from(piece);
                firstBytesWritten += buf.length;
                const wrote = await writeBufferWithBackpressure(res, buf);
                if (!wrote) return;
            }
        }

        const nextStart = startOffset + firstBytesWritten;
        if (!totalSize || finalEnd === null || nextStart > finalEnd) {
            res.end();
            return;
        }

        // Build remaining chunk ranges
        const pendingRanges = [];
        for (let pos = nextStart; pos <= finalEnd; pos += CHUNK_SIZE) {
            pendingRanges.push({
                start: pos,
                end: Math.min(pos + CHUNK_SIZE - 1, finalEnd),
            });
        }

        const fetchChunk = async (range) => {
            let lastErr;
            for (let attempt = 0; attempt < 3; attempt++) {
                if (aborted) return null;
                try {
                    const chunkResp = await fetch(targetUrl, {
                        headers: {
                            ...baseHeaders,
                            Range: `bytes=${range.start}-${range.end}`,
                        },
                        signal: abortController.signal,
                    });
                    if (!chunkResp.ok && chunkResp.status !== 206) {
                        throw new Error(`HTTP ${chunkResp.status}`);
                    }
                    return Buffer.from(await chunkResp.arrayBuffer());
                } catch (err) {
                    lastErr = err;
                    if (aborted) return null;
                }
            }
            throw lastErr;
        };

        // Sliding window: keep up to CHUNK_CONCURRENCY chunks in-flight and flush in order
        let scheduleIdx = 0;
        const inFlight = [];

        const fillWindow = () => {
            while (inFlight.length < CHUNK_CONCURRENCY && scheduleIdx < pendingRanges.length && !aborted) {
                const range = pendingRanges[scheduleIdx++];
                inFlight.push(fetchChunk(range));
            }
        };

        fillWindow();
        while (inFlight.length > 0 && !aborted) {
            const chunkPromise = inFlight.shift();
            fillWindow();
            const chunkBuf = await chunkPromise;
            if (!chunkBuf || aborted) break;
            const wrote = await writeBufferWithBackpressure(res, chunkBuf);
            if (!wrote) break;
        }

        if (!res.writableEnded) {
            res.end();
        }
    } catch (err) {
        if (!aborted) {
            console.error('Range stream error:', err.message);
            if (!res.headersSent) {
                res.status(502).send('Stream failed');
            } else if (!res.writableEnded) {
                res.end();
            }
        }
    } finally {
        req.off('close', handleAbort);
    }
}

function registerInternalStream(format) {
    const id = crypto.randomBytes(16).toString('hex');
    const entry = {
        url: format.url,
        headers: getFormatFetchHeaders(format),
        expiresAt: Date.now() + 5 * 60 * 1000,
    };
    internalStreams.set(id, entry);

    // Periodic cleanup of expired tokens
    for (const [key, val] of internalStreams.entries()) {
        if (val.expiresAt < Date.now()) internalStreams.delete(key);
    }

    return id;
}

// Loopback-only endpoint used by FFmpeg for parallel range-chunked input reading
app.get('/internal/stream/:id', async (req, res) => {
    const remote = req.ip || req.socket.remoteAddress || '';
    const isLocal =
        remote === '127.0.0.1' ||
        remote === '::1' ||
        remote === '::ffff:127.0.0.1';
    if (!isLocal) {
        return res.status(403).send('Forbidden');
    }

    const entry = internalStreams.get(req.params.id);
    if (!entry || entry.expiresAt < Date.now()) {
        internalStreams.delete(req.params.id);
        return res.status(404).send('Stream expired');
    }

    await streamRangeChunkedUrl(entry.url, entry.headers, req, res, {}, { advertiseRanges: false });
});

async function streamMediaDownload({ url, itag, title, quality, res, req }) {
    if (!isValidYouTubeUrl(url)) {
        return res.status(400).json({ error: 'Invalid YouTube URL' });
    }

    const metadata = await getCachedMetadata(url);
    const formats = Array.isArray(metadata.formats) ? metadata.formats : [];
    const selectedFormat = itag
        ? formats.find((f) => String(f.format_id) === String(itag))
        : null;

    const hasVideo = selectedFormat ? hasRealVideo(selectedFormat) : true;
    const hasAudio = selectedFormat ? hasRealAudio(selectedFormat) : false;
    const isSingleStream = selectedFormat && ((hasVideo && hasAudio) || (!hasVideo && hasAudio));

    const finalTitle = title || metadata.title || 'video';
    const finalQuality =
        quality ||
        (selectedFormat && selectedFormat.height
            ? `${selectedFormat.height}p`
            : hasVideo
              ? 'video'
              : 'audio');
    const sanitizedTitle = sanitizeFilename(finalTitle);

    // Case 1: Single stream (muxed video+audio OR audio-only)
    if (isSingleStream) {
        const ext = selectedFormat.ext || (hasVideo ? 'mp4' : 'm4a');
        const filename = `${sanitizedTitle}_${finalQuality}.${ext}`;
        const dispositionHeaders = {
            'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"`,
            'Content-Type': getMimeType(ext),
        };

        // Direct HTTPS -> stream immediately with parallel 4MB range chunks (no yt-dlp cold start)
        if (isHttpsDirect(selectedFormat) && selectedFormat.url) {
            await streamRangeChunkedUrl(
                selectedFormat.url,
                getFormatFetchHeaders(selectedFormat),
                req,
                res,
                dispositionHeaders
            );
            return;
        }

        // Fallback for HLS/m3u8 single streams
        res.header('Content-Disposition', dispositionHeaders['Content-Disposition']);
        res.header('Content-Type', dispositionHeaders['Content-Type']);

        const subprocess = ytDlpExec.exec(
            url,
            {
                ...getYtDlpBaseFlags(),
                output: '-',
                format: String(selectedFormat.format_id),
                noPart: true,
                bufferSize: '8M',
                httpChunkSize: '10M',
                concurrentFragments: 16,
                userAgent: DEFAULT_USER_AGENT,
                referer: DEFAULT_REFERER,
                downloader: 'dash,m3u8:native',
            },
            { stdio: ['ignore', 'pipe', 'pipe'] }
        );

        subprocess.stdout.pipe(res);
        subprocess.stderr.on('data', (data) => {
            const msg = data.toString();
            if (msg.toLowerCase().includes('error')) console.error(msg);
        });
        subprocess.on('close', (code) => {
            if (code !== 0 && !res.headersSent) res.status(500).send('Download failed');
        });
        req.on('close', () => {
            if (!res.writableEnded) subprocess.kill();
        });
        return;
    }

    // Case 2: High-quality video-only stream -> live zero-disk muxing of video + best audio via ffmpeg
    const videoFormat =
        selectedFormat && selectedFormat.url
            ? selectedFormat
            : formats
                  .filter((f) => hasRealVideo(f) && !hasRealAudio(f) && f.url)
                  .sort((a, b) => (b.height || 0) - (a.height || 0))[0];

    if (!videoFormat || !videoFormat.url) {
        return res.status(404).json({ error: 'Requested video format URL not available' });
    }

    const preferM4a = videoFormat.ext === 'mp4';
    const audioFormat = pickBestAudioFormat(formats, preferM4a);

    if (!audioFormat || !audioFormat.url) {
        return res.status(404).json({ error: 'Audio stream not available for merging' });
    }

    const audioIsM4a = audioFormat.ext === 'm4a' || (audioFormat.acodec || '').startsWith('mp4a');
    const useFragmentedMp4 = videoFormat.ext === 'mp4' && audioIsM4a;

    const outExt = useFragmentedMp4 ? 'mp4' : 'mkv';
    const filename = `${sanitizedTitle}_${finalQuality}.${outExt}`;

    res.header('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
    res.header('Content-Type', getMimeType(outExt));

    // Route direct HTTPS inputs through our non-seekable parallel loopback stream for full download speed
    const createdIds = [];
    const buildInputArgs = (format) => {
        if (isHttpsDirect(format)) {
            const id = registerInternalStream(format);
            createdIds.push(id);
            return ['-seekable', '0', '-i', `http://127.0.0.1:${PORT}/internal/stream/${id}`];
        }
        return [...buildFfmpegHeaderArgs(format), '-i', format.url];
    };

    const ffmpegArgs = [
        '-hide_banner',
        '-loglevel', 'error',
        '-probesize', '512k',
        '-analyzeduration', '1000000',
        ...buildInputArgs(videoFormat),
        ...buildInputArgs(audioFormat),
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c', 'copy',
        ...(useFragmentedMp4
            ? ['-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof']
            : ['-f', 'matroska']),
        'pipe:1',
    ];

    const ffmpegProc = spawn(ffmpegPath, ffmpegArgs, {
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    ffmpegProc.stdout.pipe(res);

    ffmpegProc.stderr.on('data', (data) => {
        console.error('FFmpeg stderr:', data.toString());
    });

    ffmpegProc.on('close', (code) => {
        for (const id of createdIds) internalStreams.delete(id);
        if (code !== 0 && !res.headersSent) {
            res.status(500).send('Merged stream failed');
        }
    });

    req.on('close', () => {
        for (const id of createdIds) internalStreams.delete(id);
        if (!res.writableEnded) ffmpegProc.kill('SIGKILL');
    });
}

function getFormatByteSize(format) {
    if (!format) return { bytes: null, exact: false };
    if (format.filesize && format.filesize > 0) {
        return { bytes: format.filesize, exact: true };
    }
    if (format.url) {
        try {
            const clen = Number(new URL(format.url).searchParams.get('clen'));
            if (clen > 0 && !Number.isNaN(clen)) {
                return { bytes: clen, exact: true };
            }
        } catch {
            // Ignore malformed URLs
        }
    }
    if (format.filesize_approx && format.filesize_approx > 0) {
        return { bytes: format.filesize_approx, exact: false };
    }
    return { bytes: null, exact: false };
}

// Fast instant preview (title, channel, thumbnail) in ~150ms while full formats extract
app.get('/api/preview', async (req, res) => {
    try {
        const videoUrl = req.query.url;
        if (!isValidYouTubeUrl(videoUrl)) {
            return res.status(400).json({ error: 'Invalid YouTube URL' });
        }

        const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`;
        const resp = await fetch(oembedUrl);
        if (!resp.ok) {
            return res.status(404).json({ error: 'Preview unavailable' });
        }
        const data = await resp.json();
        res.json({
            title: data.title || null,
            channel: data.author_name || null,
            thumbnail: data.thumbnail_url || null,
        });
    } catch {
        res.status(500).json({ error: 'Preview failed' });
    }
});

// Extract available formats & video metadata
app.get('/api/info', async (req, res) => {
    try {
        const videoUrl = req.query.url;
        if (!isValidYouTubeUrl(videoUrl)) {
            return res.status(400).json({ error: 'Invalid YouTube URL' });
        }

        const rawInfo = await getCachedMetadata(videoUrl);
        const mediaFormats = (rawInfo.formats || []).filter(
            (f) => (hasRealVideo(f) || hasRealAudio(f)) && f.url
        );

        const bestM4aAudio = pickBestAudioFormat(mediaFormats, true);
        const bestAnyAudio = pickBestAudioFormat(mediaFormats, false);

        const metadata = {
            videoId: rawInfo.id,
            title: rawInfo.title,
            channel: rawInfo.channel || rawInfo.uploader || null,
            thumbnail: rawInfo.thumbnail,
            duration: rawInfo.duration,
            formats: mediaFormats.map((f) => {
                const hasVideo = hasRealVideo(f);
                const hasAudio = hasRealAudio(f);
                const baseSize = getFormatByteSize(f);

                let totalBytes = baseSize.bytes;
                let sizeExact = baseSize.exact;

                // Include the matched audio stream size for video-only formats that will be live-muxed
                if (hasVideo && !hasAudio && baseSize.bytes) {
                    const matchedAudio = f.ext === 'mp4' ? bestM4aAudio : bestAnyAudio;
                    const audioSize = getFormatByteSize(matchedAudio);
                    if (audioSize.bytes) {
                        totalBytes = baseSize.bytes + audioSize.bytes;
                        sizeExact = false; // Live MP4/MKV container overhead slightly adjusts final bytes
                    }
                }

                return {
                    itag: f.format_id,
                    qualityLabel: hasVideo
                        ? f.height
                            ? `${f.height}p`
                            : f.format_note || 'Video'
                        : 'Audio',
                    container: f.ext,
                    protocol: f.protocol || null,
                    hasVideo,
                    hasAudio,
                    audioBitrate: f.abr || f.tbr || null,
                    contentLength: totalBytes,
                    sizeExact,
                    approxDurationMs: (f.duration || rawInfo.duration || 0) * 1000,
                    height: f.height || null,
                    fps: f.fps || null,
                    vcodec: f.vcodec || null,
                    acodec: f.acodec || null,
                    url: f.url,
                };
            }),
        };

        res.json(metadata);
    } catch (error) {
        console.error('Error fetching video info:', error);
        res.status(500).json({ error: 'Failed to fetch video info' });
    }
});

// Direct Download Endpoint
app.get('/api/download', async (req, res) => {
    try {
        const { url, itag, title, quality } = req.query;
        await streamMediaDownload({ url, itag, title, quality, res, req });
    } catch (error) {
        console.error('Download error:', error);
        if (!res.headersSent) res.status(500).json({ error: 'Download failed' });
    }
});

// Direct URL Cache Endpoint
app.get('/api/direct-url', async (req, res) => {
    try {
        const { url, itag, title, quality } = req.query;
        if (!isValidYouTubeUrl(url)) {
            return res.status(400).json({ error: 'Invalid YouTube URL' });
        }

        const metadata = await getCachedMetadata(url);
        const selectedFormat = metadata.formats.find((f) => f.format_id === itag);

        if (!selectedFormat || !selectedFormat.url) {
            return res.status(404).json({ error: 'Format not found' });
        }

        const finalTitle = title || metadata.title;
        const finalQuality = quality || (selectedFormat.height ? `${selectedFormat.height}p` : 'audio');
        const sanitizedTitle = sanitizeFilename(finalTitle);
        const filename = `${sanitizedTitle}_${finalQuality}.${selectedFormat.ext || 'mp4'}`;

        res.json({ url: selectedFormat.url, filename, quality: finalQuality });
    } catch (error) {
        res.status(500).json({ error: 'Direct URL failed' });
    }
});

// Masked Token Streaming Endpoint
app.get('/cdn/:token', async (req, res) => {
    try {
        const params = decodeToken(req.params.token);
        const { url, itag, title, quality } = params;
        await streamMediaDownload({ url, itag, title, quality, res, req });
    } catch (error) {
        console.error('CDN Error:', error);
        if (!res.headersSent) res.status(403).send('Invalid or Expired CDN Token');
    }
});

app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});
