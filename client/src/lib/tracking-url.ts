export function extractTrackingUrl(responseBody: string | null): string | null {
  if (!responseBody) return null;
  try {
    const result: unknown = JSON.parse(responseBody);
    if (!result || typeof result !== 'object' || !('trackingUrl' in result) || typeof result.trackingUrl !== 'string') return null;
    const url = new URL(result.trackingUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}
