import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeHtmlEntities,
  normalizeRichHtml,
  parseRichText,
  toPlainText,
} from './contentSanitizer';

test('renders Kimi no Na wa example with clean paragraphs, breaks, and emphasis', () => {
  const raw =
    'Mitsuha Miyamizu lives in Tokyo.<br><br>Meanwhile, Taki Tachibana...<br> <i>Kimi no Na wa.</i>';
  const parsed = parseRichText(raw);

  assert.equal(parsed.paragraphs.length, 2);
  assert.deepEqual(parsed.paragraphs[0], {
    children: [{ type: 'text', value: 'Mitsuha Miyamizu lives in Tokyo.' }],
  });
  assert.deepEqual(parsed.paragraphs[1], {
    children: [
      { type: 'text', value: 'Meanwhile, Taki Tachibana...' },
      { type: 'break' },
      { type: 'mark', tag: 'em', children: [{ type: 'text', value: 'Kimi no Na wa.' }] },
    ],
  });
  assert.equal(
    parsed.plainText,
    'Mitsuha Miyamizu lives in Tokyo.\n\nMeanwhile, Taki Tachibana...\nKimi no Na wa.'
  );
  assert.equal(
    normalizeRichHtml(raw),
    'Mitsuha Miyamizu lives in Tokyo.<br><br>Meanwhile, Taki Tachibana...<br><em>Kimi no Na wa.</em>'
  );
});

test('decodes single and double-escaped HTML entities before tokenizing', () => {
  const escaped =
    'Line one &amp; more.&lt;br&gt;&lt;br&gt;&lt;b&gt;Season 2&lt;/b&gt; &amp;ldquo;Returns&amp;rdquo; &amp;#039;Now&amp;#039;';
  const normalized = normalizeRichHtml(escaped);
  assert.equal(
    normalized,
    'Line one &amp; more.<br><br><strong>Season 2</strong> \u201cReturns\u201d \'Now\''
  );
  assert.equal(
    toPlainText(escaped, true),
    'Line one & more. Season 2 \u201cReturns\u201d \'Now\''
  );
});

test('strips XSS payloads, event handlers, javascript URLs, iframes, svgs, and styles', () => {
  const malicious =
    '<script>alert(1)</script><img src="x" onerror="alert(2)"><iframe src="https://evil.test"></iframe>' +
    '<svg onload="alert(3)">bad</svg><style>body{display:none}</style>' +
    '<a href="javascript:alert(4)" onclick="steal()">Safe Anchor Text</a>' +
    '<b onmouseover="evil()">Bold</b> <u>Underline</u>';

  const normalized = normalizeRichHtml(malicious);
  assert.ok(!normalized.includes('script'));
  assert.ok(!normalized.includes('onerror'));
  assert.ok(!normalized.includes('onload'));
  assert.ok(!normalized.includes('javascript:'));
  assert.ok(!normalized.includes('iframe'));
  assert.ok(!normalized.includes('evil'));
  assert.equal(
    normalized,
    'Safe Anchor Text<strong>Bold</strong> <u>Underline</u>'
  );
});

test('handles nested, malformed, and unclosed HTML tags safely', () => {
  const malformed = '<b><i>Nested and unclosed bold';
  const normalized = normalizeRichHtml(malformed);
  assert.equal(normalized, '<strong><em>Nested and unclosed bold</em></strong>');

  const misnested = '<b><i>Hi</b> there</i>';
  const parsedMisnested = parseRichText(misnested);
  assert.equal(parsedMisnested.plainText, 'Hi there');
});

test('preserves comparison operators that are not HTML tags', () => {
  const text = 'Power level: 3 < 5 & 9 > 4.';
  const parsed = parseRichText(text);
  assert.equal(parsed.plainText, 'Power level: 3 < 5 & 9 > 4.');
  assert.equal(normalizeRichHtml(text), 'Power level: 3 &lt; 5 &amp; 9 &gt; 4.');
});

test('collapses excessive line breaks and handles null/empty safely', () => {
  const excessive = '<br><br><br><p>   </p><p>Hello</p><br/><br/><br/>World';
  assert.equal(normalizeRichHtml(excessive), 'Hello<br><br>World');
  assert.deepEqual(parseRichText(null), { paragraphs: [], plainText: '' });
  assert.deepEqual(parseRichText('   <br>  '), { paragraphs: [], plainText: '' });
  assert.equal(decodeHtmlEntities(undefined), '');
});
