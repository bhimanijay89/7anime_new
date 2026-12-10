import test from 'node:test';
import assert from 'node:assert/strict';
import type React from 'react';
import {
  buildBannerFallbackChain,
  buildPosterFallbackChain,
  buildSelfHostedImageRelayUrl,
  failedImageUrls,
  getOptimizedBannerProps,
  getOptimizedCoverProps,
  getOptimizedThumbProps,
  handleOptimizedImageError,
  isAniListCdnUrl,
  isValidHttpImageUrl,
  upgradeHighResImageUrl,
} from './optimizeImage.ts';

test('isAniListCdnUrl detects only https AniList CDN URLs safely', () => {
  assert.equal(isAniListCdnUrl('https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/1.jpg'), true);
  assert.equal(isAniListCdnUrl('https://img.anili.st/media/1'), true);
  assert.equal(isAniListCdnUrl('http://s4.anilist.co/file/1.jpg'), false);
  assert.equal(isAniListCdnUrl('/assets/posters/local.webp'), false);
  assert.equal(isAniListCdnUrl('https://image.tmdb.org/t/p/original/abc.jpg'), false);
  assert.equal(isAniListCdnUrl('not a url'), false);
});

test('upgradeHighResImageUrl upgrades AniList, MyAnimeList, and Kitsu URLs to direct full-HD variants', () => {
  assert.equal(
    upgradeHighResImageUrl('https://s4.anilist.co/file/anilistcdn/media/anime/cover/small/bx1-test.png'),
    'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-test.png'
  );
  assert.equal(
    upgradeHighResImageUrl('http://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx1-test.png'),
    'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-test.png'
  );
  assert.equal(
    upgradeHighResImageUrl('https://cdn.myanimelist.net/images/anime/1015/138006t.jpg'),
    'https://cdn.myanimelist.net/images/anime/1015/138006l.jpg'
  );
  assert.equal(
    upgradeHighResImageUrl('https://cdn.myanimelist.net/images/anime/1015/138006.jpg'),
    'https://cdn.myanimelist.net/images/anime/1015/138006l.jpg'
  );
  assert.equal(
    upgradeHighResImageUrl('https://media.kitsu.app/anime/poster_images/1/small.jpg'),
    'https://media.kitsu.app/anime/poster_images/1/large.jpg'
  );
  assert.equal(upgradeHighResImageUrl('/placeholder-banner.svg'), '/placeholder-banner.svg');
});

test('getOptimizedCoverProps and getOptimizedBannerProps serve direct full-HD CDN URLs without wsrv.nl', () => {
  const poster = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx1-test.png';
  const cover = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-extra.png';
  const res = getOptimizedCoverProps(poster, cover);

  assert.equal(res.src, cover);
  assert.ok(!res.src.includes('wsrv.nl'));
  assert.equal(res.srcSet, undefined);
  assert.deepEqual(res.candidates, [
    cover,
    'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-test.png',
    '/placeholder-poster.svg',
  ]);

  const banner = 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/21-test.jpg';
  const opt = getOptimizedBannerProps(banner);
  assert.equal(opt.src, banner);
  assert.ok(!opt.src.includes('wsrv.nl'));

  const local = '/assets/posters/custom.webp';
  assert.equal(getOptimizedBannerProps(local).src, local);
  assert.equal(getOptimizedThumbProps(local, 120).src, local);
});

test('buildBannerFallbackChain & buildPosterFallbackChain order direct HD sources before placeholder SVGs', () => {
  const bannerChain = buildBannerFallbackChain({
    bannerImage: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/10-b.jpg',
    coverImageExtraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/10-xl.jpg',
    coverImageLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/10-m.jpg',
  });
  assert.deepEqual(bannerChain, [
    'https://s4.anilist.co/file/anilistcdn/media/anime/banner/10-b.jpg',
    'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/10-xl.jpg',
    'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/10-m.jpg',
    '/placeholder-banner.svg',
  ]);

  const posterChain = buildPosterFallbackChain({
    coverImageExtraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/10-xl.jpg',
    coverImageLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/10-m.jpg',
    bannerImage: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/10-b.jpg',
  });
  assert.deepEqual(posterChain, [
    'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/10-xl.jpg',
    'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/10-m.jpg',
    'https://s4.anilist.co/file/anilistcdn/media/anime/banner/10-b.jpg',
    '/placeholder-poster.svg',
  ]);
});

test('handleOptimizedImageError tries /api/img relay on direct CDN failure before advancing to local placeholder', () => {
  failedImageUrls.clear();
  const rawUrl = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-test.jpg';
  const localFallback = '/placeholder-poster.svg';
  const removedAttrs: string[] = [];

  const imgEl: {
    src: string;
    currentSrc: string;
    srcset: string;
    sizes: string;
    style: { display: string };
    dataset: Record<string, string>;
    hasAttribute: (name: string) => boolean;
    getAttribute: (name: string) => string | null;
    removeAttribute: (name: string) => void;
  } = {
    src: rawUrl,
    currentSrc: rawUrl,
    srcset: '',
    sizes: '',
    style: { display: '' },
    dataset: {},
    hasAttribute(name: string) {
      return name === 'srcset' ? Boolean(this.srcset) : false;
    },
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

  // 1st failure: direct CDN URL failed -> retry via self-hosted /api/img?url=...
  handleOptimizedImageError({ currentTarget: imgEl } as unknown as React.SyntheticEvent<HTMLImageElement>, rawUrl, localFallback);
  assert.equal(imgEl.src, buildSelfHostedImageRelayUrl(rawUrl));
  assert.equal(imgEl.dataset.relayFallbackApplied, 'true');

  // 2nd failure: relay also failed -> advance to local placeholder
  imgEl.currentSrc = imgEl.src;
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

  // 3rd failure: placeholder also failed -> hide cleanly and fire exhausted
  imgEl.currentSrc = localFallback;
  handleOptimizedImageError(
    { currentTarget: imgEl } as unknown as React.SyntheticEvent<HTMLImageElement>,
    rawUrl,
    localFallback,
    () => {
      exhausted = true;
    }
  );
  assert.equal(exhausted, true);
  assert.equal(imgEl.style.display, 'none');

  const afterFail = getOptimizedCoverProps(rawUrl, rawUrl, localFallback);
  assert.equal(afterFail.src, localFallback);
  failedImageUrls.clear();
});

test('isValidHttpImageUrl rejects self-proxy loops, data/blob URLs, and malformed ?url= strings', () => {
  assert.equal(isValidHttpImageUrl('/api/image-proxy?url=https://s4.anilist.co/x.jpg'), false);
  assert.equal(isValidHttpImageUrl('/api/img?url=https://s4.anilist.co/x.jpg'), false);
  assert.equal(isValidHttpImageUrl('https://example.com/?url='), false);
  assert.equal(isValidHttpImageUrl('data:image/png;base64,abc'), false);
  assert.equal(isValidHttpImageUrl('blob:https://example.com/123'), false);
  assert.equal(isValidHttpImageUrl('https://media.kitsu.app/anime/poster_images/1/medium.jpg'), true);
  assert.equal(isAniListCdnUrl('https://wsrv.nl/?url=https://s4.anilist.co/x.jpg'), false);
});
