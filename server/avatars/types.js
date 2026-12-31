// The kinds of picture, by file extension
export const CONTENT_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  // Not accepted for upload, only kept when taken over from the old storage
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

export const UPLOADABLE = ['png', 'jpg', 'gif', 'webp', 'avif', 'svg'];

// Enough to get past the comments an SVG file may start with
export const HEAD_BYTES = 64 * 1024;

const startsWith = (buffer, bytes, at = 0) => buffer.subarray(at, at + bytes.length).equals(Buffer.from(bytes, 'latin1'));

const isAvif = (head) => {
  if (!startsWith(head, 'ftyp', 4)) return false;
  // Major and compatible brands of the first box
  const box = head.subarray(8, Math.min(head.readUInt32BE(0), 256)).toString('latin1');
  return /^(?:.{4})*?avi[fs]/s.test(box);
};

const isSvg = (head) => {
  let text = head.toString('utf8').replace(/^\uFEFF/, '').trimStart();
  // Skip the XML declaration, comments and the document type
  while (text.startsWith('<?') || text.startsWith('<!')) {
    let end = '>';
    if (text.startsWith('<?')) end = '?>';
    else if (text.startsWith('<!--')) end = '-->';
    else if (/^<!DOCTYPE[^>[]*\[/i.test(text)) end = ']>';
    const at = text.indexOf(end, 2);
    if (at < 0) return false;
    text = text.slice(at + end.length).trimStart();
  }
  return /^<svg[\s/>]/.test(text);
};

/** The extension that matches the content, or null. Names and headers play no part. */
export const detectType = (head) => {
  if (startsWith(head, '\x89PNG\r\n\x1a\n')) return 'png';
  if (startsWith(head, '\xff\xd8\xff')) return 'jpg';
  if (startsWith(head, 'GIF87a') || startsWith(head, 'GIF89a')) return 'gif';
  if (startsWith(head, 'RIFF') && startsWith(head, 'WEBP', 8)) return 'webp';
  if (head.length >= 12 && isAvif(head)) return 'avif';
  if (startsWith(head, 'BM')) return 'bmp';
  if (startsWith(head, '\0\0\x01\0')) return 'ico';
  return isSvg(head) ? 'svg' : null;
};
