export const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

/**
 * Encode a JSON payload as a UTF-8 safe URL-friendly base64url token.
 */
export function encodeDownloadToken(payload) {
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let binary = '';
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function buildDownloadUrl(payload) {
    return `${API_BASE_URL}/cdn/${encodeDownloadToken(payload)}`;
}
