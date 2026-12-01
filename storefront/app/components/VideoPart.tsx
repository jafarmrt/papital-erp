import { useEffect, useRef } from 'react';
import { isBlank, type SitePageSection } from '../lib/pages';
import { usePageMediaPath, usePageVideoPath } from '../lib/pageMedia';
import { playSilentLoop } from '../lib/silentLoop';
import { Title } from './PagePieces';

/**
 * Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13): «فیلم کوتاه». The browser's own player with
 * its controls, so it works without a script; until it is played only the poster is drawn and nothing of the video is
 * read (`preload="none"`). With «بی‌صدا و پشت سر هم» the video is silent and starts over at its end; a small script then
 * plays it while at least half of it is in view and pauses it when it leaves, unless the visitor asked for less motion
 * (then it waits for the play button, as without a script). The controls stay, so it can always be stopped, and once the
 * visitor pauses it or turns its sound on it no longer starts or stops by itself (`silentLoop.ts`).
 */
type Part = Extract<SitePageSection, { kind: 'video' }>;

export function VideoPart({ section, lead }: { section: Part; lead: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const mediaPath = usePageMediaPath();
  const videoPath = usePageVideoPath();
  const width = section.video.width ?? section.poster.width ?? 1600;
  const height = section.video.height ?? section.poster.height ?? 900;
  // an upright video is drawn narrower, so a computer's screen holds it whole
  const tall = height > width;
  const name = !isBlank(section.title) ? section.title : !isBlank(section.caption) ? section.caption : 'فیلم کوتاه';

  useEffect(() => {
    const video = ref.current;
    if (!section.silentLoop || !video || typeof IntersectionObserver === 'undefined') return;
    return playSilentLoop(video, (seen) => {
      // the callback comes at half in view either way; whether it is half in view is the ratio, not «intersecting»
      const watcher = new IntersectionObserver(([entry]) => seen(Boolean(entry?.isIntersecting && entry.intersectionRatio >= 0.5)), { threshold: 0.5 });
      watcher.observe(video);
      return () => watcher.disconnect();
    }, Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches), {
      hidden: () => document.hidden,
      onShow: (listener) => {
        const shown = () => { if (!document.hidden) listener(); };
        document.addEventListener('visibilitychange', shown);
        return () => document.removeEventListener('visibilitychange', shown);
      },
    });
  }, [section.silentLoop, section.video.sha256]);

  return (
    <figure className={tall ? 'mx-auto max-w-sm space-y-4' : 'mx-auto max-w-4xl space-y-4'}>
      <Title lead={lead}>{section.title}</Title>
      <video ref={ref} controls playsInline preload="none" poster={mediaPath(section.poster.sha256)} width={width} height={height}
        muted={section.silentLoop} loop={section.silentLoop} aria-label={name}
        // the video's own shape, not its poster's: a browser sizes a video it has not read by the poster
        style={{ aspectRatio: `${width} / ${height}` }} className="block h-auto w-full rounded-surface bg-primary object-contain">
        <source src={videoPath(section.video.sha256)} type="video/mp4" />
      </video>
      {!isBlank(section.caption) ? <figcaption className="text-base leading-8 break-words opacity-90">{section.caption}</figcaption> : null}
    </figure>
  );
}
