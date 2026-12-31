import { describe, it, expect } from 'vitest';
import { detectType } from './types.js';

const bytes = (text) => Buffer.from(text, 'latin1');

describe('detectType', () => {
  it.each([
    ['png', '\x89PNG\r\n\x1a\n....'],
    ['jpg', '\xff\xd8\xff\xe0....'],
    ['gif', 'GIF87a....'],
    ['gif', 'GIF89a....'],
    ['webp', 'RIFF\0\0\0\0WEBPVP8 '],
    ['avif', '\0\0\0\x1cftypavif\0\0\0\0avifmif1'],
    ['avif', '\0\0\0\x1cftypmif1\0\0\0\0mif1avifmiaf'],
    ['bmp', 'BM....'],
    ['ico', '\0\0\x01\0....'],
    ['svg', '<svg/>'],
    ['svg', '<svg xmlns="http://www.w3.org/2000/svg">'],
    ['svg', '\xef\xbb\xbf  <?xml version="1.0"?>\n<!-- made by hand -->\n<svg>'],
    ['svg', '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<svg>'],
    ['svg', '<!DOCTYPE svg [ <!ENTITY a "b"> ]>\n<svg>'],
  ])('should recognise %s', (type, content) => {
    expect(detectType(bytes(content))).toBe(type);
  });

  it.each([
    '', 'text', '<html><svg/></html>', '<svgx>', '<!-- <svg> ', '<?xml version="1.0"?><html/>',
    'RIFF\0\0\0\0WAVEfmt ', '\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'MZ\x90\0', '%PDF-1.7',
  ])('should not accept %j', (content) => {
    expect(detectType(bytes(content))).toBeNull();
  });
});
