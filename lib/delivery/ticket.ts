export const mediaTicketType = 'application/vnd.streamframe.media-ticket+json';
export const ticketSegment = /\.(?:ts|m4s|mp4|aac)$/i;

export function b2Origin(region: string | undefined) {
  return region && /^[a-z]{2}-[a-z]+-\d{3}$/.test(region)
    ? `https://s3.${region}.backblazeb2.com` : undefined;
}

export function ticketRequests(entry: string, storage: string, signal: AbortSignal) {
  const playlist = new URL(entry);
  const prefix = playlist.pathname.slice(0, playlist.pathname.lastIndexOf('/') + 1);
  return async (xhr: XMLHttpRequest, url: string) => {
    const object = new URL(url);
    if (object.origin !== playlist.origin || !object.pathname.startsWith(prefix) ||
      !ticketSegment.test(object.pathname)) return;

    const response = await fetch(object, {
      headers: {Accept: mediaTicketType}, redirect: 'error', credentials: 'omit',
      cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
    });
    if (!response.ok || response.headers.get('Content-Type') !== mediaTicketType)
      throw new Error('Media segment unavailable.');
    const {url: signed} = await response.json();
    const target = new URL(signed);
    const key = object.pathname.split('/').slice(-2).join('/');
    if (target.origin !== storage || target.username || target.password || target.hash ||
      !target.pathname.endsWith('/' + key) || !target.searchParams.has('X-Amz-Signature'))
      throw new Error('Invalid media segment response.');
    signal.throwIfAborted();
    xhr.open('GET', target.href, true);
  };
}
