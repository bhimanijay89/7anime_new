import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWsrvWebpUrl,
  failedImageUrls,
  getOptimizedBannerProps,
  getOptimizedCoverProps,
  getOptimizedThumbProps,
  handleOptimizedImageError,
  isAniListCdnUrl,
  isValidHttpImageUrl,
} from './optimizeImage.ts';

test('isAniListCdnUrl detects only https://s4.anilist.co URLs safely', () => {
  assert.equal(isAniListCdnUrl('https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/1.jpg'), true);
  assert.equal(isAniListCdnUrl('http://s4.anilist.co/file/1.jpg'), false);
  assert.equal(isAniListCdnUrl('/assets/posters/local.webp'), false);
  assert.equal(isAniListCdnUrl('https://image.tmdb.org/t/p/original/abc.jpg'), false);
  assert.equal(isAniListCdnUrl('not a url'), false);
});

test('getOptimizedCoverProps builds responsive WebP srcSet with exact cover sizes', () => {
  const poster = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx1-test.png';
  const cover = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-test.png';
  const res = getOptimizedCoverProps(poster, cover);

  assert.ok(res.src.startsWith('https://wsrv.nl/?url='));
  assert.match(res.src, /&w=320&output=webp&q=80/);
  assert.match(res.srcSet || '', /&w=240&output=webp&q=80 240w/);
  assert.match(res.srcSet || '', /&w=360&output=webp&q=80 360w/);
  assert.equal(res.sizes, '(max-width: 767px) 169px, (max-width: 1200px) 185px, 223px');
  assert.equal(res.fallbackSrc, poster);
});

test('getOptimizedBannerProps builds 640w/1280w WebP srcSet and passes through non-AniList URLs untouched', () => {
  const banner = 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/21-test.jpg';
  const opt = getOptimizedBannerProps(banner);
  assert.match(opt.src, /&w=1280&output=webp&q=80/);
  assert.match(opt.srcSet || '', /&w=640&output=webp&q=80 640w/);
  assert.match(opt.srcSet || '', /&w=1280&output=webp&q=80 1280w/);
  assert.equal(opt.sizes, '(max-width: 768px) 100vw, 1280px');
  assert.equal(opt.fallbackSrc, banner);

  const local = '/assets/posters/custom.webp';
  assert.equal(getOptimizedBannerProps(local).src, local);
  assert.equal(buildWsrvWebpUrl(local, 320), local);
  assert.equal(getOptimizedThumbProps(local, 120).src, local);
});

test('handleOptimizedImageError reverts wsrv.nl failures cleanly to raw s4.anilist.co URL first, then local fallback', () => {
  const rawUrl = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx1-test.jpg';
  const localFallback = '/assets/posters/fallback.webp';
  const removedAttrs: string[] = [];

  const imgEl: {
    src: string;
    currentSrc: string;
    srcset: string;
    sizes: string;
    dataset: Record<string, string>;
    getAttribute: (name: string) => string | null;
    removeAttribute: (name: string) => void;
  } = {
    src: buildWsrvWebpUrl(rawUrl, 320),
    currentSrc: buildWsrvWebpUrl(rawUrl, 240),
    srcset: `${buildWsrvWebpUrl(rawUrl, 240)} 240w`,
    sizes: '(max-width: 767px) 169px, 223px',
    dataset: {},
    getAttribute(name: string) {
      if (name === 'src') return this.src;
      if (name === 'srcset') return this.srcset || null;
      return null;
    },
    removeAttribute(name: string) {
      removedAttrs.push(name);
      if (name === 'srcset') this.srcset = '';
      if (name === 'sizes') this.sizes = '';
    },
  };

  // 1st failure (wsrv.nl proxy failed): must clear srcset/sizes and revert to raw s4.anilist.co URL
  handleOptimizedImageError({ currentTarget: imgEl } as unknown as React.SyntheticEvent<HTMLImageElement>, rawUrl, localFallback);
  assert.equal(imgEl.src, rawUrl);
  assert.equal(imgEl.srcset, '');
  assert.ok(removedAttrs.includes('srcset') && removedAttrs.includes('sizes'));
  assert.equal(imgEl.dataset.proxyFallbackApplied, 'true');

  // Simulate raw s4.anilist.co ALSO failing -> must advance to local fallback
  imgEl.currentSrc = rawUrl;
  let exhausted = false;
  handleOptimizedImageError(
    { currentTarget: imgEl } as unknown as React.SyntheticEvent<HTMLImageElement>,
    rawUrl,
    localFallback,
    () => {
      exhausted = true;
    }
  );
  assert.equal(imgEl.src, localFallback);
  assert.equal(exhausted, false);

  // 3rd error -> exhausted callback fires without looping
  handleOptimizedImageError(
    { currentTarget: imgEl } as unknown as React.SyntheticEvent<HTMLImageElement>,
    rawUrl,
    localFallback,
    () => {
      exhausted = true;
    }
  );
  assert.equal(exhausted, true);

  // Subsequent getOptimizedCoverProps with failed URLs skips directly to local fallback via failedImageUrls circuit breaker
  assert.ok(failedImageUrls.has(rawUrl));
  const afterFail = getOptimizedCoverProps(rawUrl, rawUrl, localFallback);
  assert.equal(afterFail.src, localFallback);
  failedImageUrls.clear();
});

test('isValidHttpImageUrl rejects self-proxy loops, data/blob URLs, and malformed ?url= strings', () => {
  assert.equal(isValidHttpImageUrl('/api/image-proxy?url=https://s4.anilist.co/x.jpg'), false);
  assert.equal(isValidHttpImageUrl('https://example.com/?url='), false);
  assert.equal(isValidHttpImageUrl('data:image/png;base64,abc'), false);
  assert.equal(isValidHttpImageUrl('blob:https://example.com/123'), false);
  assert.equal(isValidHttpImageUrl('https://media.kitsu.app/anime/poster_images/1/medium.jpg'), true);
  assert.equal(isAniListCdnUrl('https://wsrv.nl/?url=https://s4.anilist.co/x.jpg'), false);
});
