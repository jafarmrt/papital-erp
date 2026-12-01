import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { isRowSwipe, type SiteShortcut, type SiteSlide, type SliderLayout } from '../../lib/home';
import type { SitePageImage } from '../../lib/pages';
import { usePageMediaPath } from '../../lib/pageMedia';
import { faNumber } from '../../lib/format';
import { lessMotion } from '../../lib/motion';

/** how long a slide stays before the slider moves on by itself (start plan §7.2) */
export const SLIDE_SECONDS = 6;

/**
 * v12 phase 10e: the home page's «اسلایدر» and «بنر». The slider is a row the browser itself scrolls and snaps, so it
 * works by a swipe before any script has loaded and needs no library; the arrows, the dots and its own movement only
 * ask the browser to scroll. Every slide has the same box (4:5 on a phone held upright, 8:3 otherwise, and never
 * more than 78% of the window's height), whatever the shape of its image, so nothing jumps; the image fills the box,
 * and a phone held upright gets the other crop when the shop chose one. The words stand over the foot of the image
 * and are part of the box's height: a long title or text is shortened to two or three lines, and words still too
 * tall for the box make the row taller (every slide with it), so the box never cuts them. The first slide's image is loaded early (it is the largest thing on
 * the page).
 *
 * It moves on by itself every six seconds, and stops while the pointer is over it or a keyboard's focus is inside it, for good
 * once the visitor moves it by hand (an arrow, a dot, a swipe, the arrow keys) or presses «ایستادن», and never starts
 * for a visitor who asked for less motion.
 * Without the script the first slide is there and the row still scrolls; the controls are drawn only once they work.
 *
 * Site design piece 9 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.5): a slider the shop set to «split» lays each
 * slide out in two equal halves from 768 px, the words on a light ground on one side and the image on the other, so an
 * upright photo taken from close by is never cut by a wide box nor covered by words; on a phone the image comes first
 * (4:5, or the phone's own crop) and the words under it, while a screen reader still hears the words first. Nothing is
 * written over the image and no shade is drawn on it. Under either layout, the shop's shortcuts are one row of links.
 */
function WideImage({ image, mobile, eager, fill, upright = false }: {
  image: SitePageImage; mobile: SitePageImage | null; eager: boolean; /** fill the slide's box */ fill: boolean;
  /** piece 9, an upright photo in a half: where the phone's crop is the right one, and the crop keeps more of the top (a face) than of the foot */
  upright?: boolean;
}) {
  const media = usePageMediaPath();
  const [width, height] = [image.width ?? 1600, image.height ?? 600];
  return (
    <picture className={fill ? 'absolute inset-0 block overflow-hidden' : undefined}>
      {/* a slide's box is upright only on a phone held upright, so only there is the upright crop the right one */}
      {mobile ? <source media={upright ? '(max-width: 767px)' : fill ? '(max-width: 639px) and (orientation: portrait)' : '(max-width: 639px)'} srcSet={media(mobile.sha256)} width={mobile.width ?? 800} height={mobile.height ?? 1000} /> : null}
      <img
        src={media(image.sha256)} alt={image.alt} width={width} height={height} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : undefined} decoding="async"
        className={!fill ? 'block h-auto max-h-[78vh] w-full bg-muted object-cover' : upright ? 'block h-full w-full bg-muted object-cover object-[50%_30%]' : 'block h-full w-full bg-muted object-cover'}
      />
    </picture>
  );
}

function SlideLink({ slide, className, children }: { slide: Pick<SiteSlide, 'href' | 'external'>; className: string; children: React.ReactNode }) {
  return slide.external
    ? <a href={slide.href} rel="noopener noreferrer" className={className}>{children}</a>
    : <Link to={slide.href} className={className}>{children}</Link>;
}

/** piece 9: one slide of a «split» slider, the words in one half and the image in the other */
function SplitSlide({ slide, Title, eager }: { slide: SiteSlide; Title: 'h1' | 'p'; eager: boolean }) {
  const words = slide.kicker || slide.title || slide.text || slide.buttonLabel;
  return (
    <>
      {/* first in the page, so a screen reader hears the words before the image; drawn under the image on a phone */}
      {words ? (
        <div className="flex flex-col justify-center bg-muted px-4 py-8 sm:px-16 md:py-12 lg:px-20">
          {slide.kicker ? <p className="text-base font-bold text-brand break-words">{slide.kicker}</p> : null}
          {slide.title ? <Title className="mt-2 font-heading text-3xl font-extrabold leading-tight text-balance break-words lg:text-5xl">{slide.title}</Title> : null}
          {slide.text ? <p className="mt-3 max-w-xl text-lg leading-8 text-muted-foreground break-words">{slide.text}</p> : null}
          {slide.buttonLabel ? (
            <SlideLink slide={slide} className="mt-6 inline-flex min-h-12 max-w-full items-center gap-2 self-start rounded-control bg-primary px-6 py-2 text-lg font-bold text-primary-foreground underline-offset-4 hover:underline">
              <span className="min-w-0 [overflow-wrap:anywhere]">{slide.buttonLabel}</span><ArrowLeft className="size-5 shrink-0" aria-hidden />
            </SlideLink>
          ) : null}
        </div>
      ) : null}
      {/* 4:5 on a phone (never more than most of the screen's height), half the row from 768 px; a slide without words gives the image the whole row */}
      <div className={`relative order-first aspect-[4/5] max-h-[78vh] w-full md:order-none md:aspect-auto md:max-h-none md:min-h-[min(46vw,78vh)] ${words ? '' : 'md:col-span-2'}`}>
        <WideImage image={slide.image} mobile={slide.mobileImage} eager={eager} fill upright />
      </div>
    </>
  );
}

/** piece 9: «میان‌برهای زیر اسلایدر», one row of links that scrolls sideways on a phone */
function Shortcuts({ shortcuts }: { shortcuts: readonly SiteShortcut[] }) {
  return (
    <nav aria-label="میان‌برها" className="border-b border-border bg-background" data-slider-shortcuts>
      <ul className="scrollbar-none mx-auto flex max-w-7xl gap-2 overflow-x-auto px-4 py-3 lg:flex-wrap lg:justify-center lg:px-8">
        {shortcuts.map((shortcut, index) => (
          <li key={index} className="shrink-0">
            <SlideLink slide={shortcut} className="inline-flex min-h-11 items-center whitespace-nowrap rounded-control border border-border bg-card px-4 font-medium transition-colors duration-(--motion) hover:border-brand">
              {shortcut.label}
            </SlideLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function HomeSlider({ slides, layout = 'overlay', shortcuts = [], heading }: {
  slides: readonly SiteSlide[]; layout?: SliderLayout; shortcuts?: readonly SiteShortcut[]; /** the first slide's title is the page's `<h1>` */ heading: boolean;
}) {
  const split = layout === 'split';
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  // where the slider is, or is on its way to: two quick presses of «بعدی» move two slides
  const aim = useRef(0);
  const many = slides.length > 1;
  // the controls are drawn once the script that makes them work has loaded
  const [ready, setReady] = useState(false);
  // a visitor who asked for less motion: nothing moves by itself and nothing glides
  const [calm, setCalm] = useState(true);
  const [playing, setPlaying] = useState(false);
  // two holds, each lifted by its own end: the pointer over the slider, and a keyboard's focus inside it
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const touchFrom = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!many) return;
    setReady(true);
    setCalm(lessMotion());
    setPlaying(!lessMotion());
  }, [many]);
  // the slide most in view is the current one, however the visitor got there (a swipe, an arrow, a dot, the keyboard)
  useEffect(() => {
    const list = track.current;
    if (!list || !many || typeof IntersectionObserver === 'undefined') return undefined;
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const index = Number((entry.target as HTMLElement).dataset.slide);
        aim.current = index;
        setCurrent(index);
      }
    }, { root: list, threshold: 0.6 });
    for (const item of Array.from(list.children)) seen.observe(item);
    return () => seen.disconnect();
  }, [many, slides.length]);
  const go = useCallback((index: number) => {
    const list = track.current;
    const next = (index + slides.length) % slides.length;
    const item = list?.children[next] as HTMLElement | undefined;
    if (!list || !item) return;
    aim.current = next;
    // the row alone is scrolled (never the page, which a slider out of view would otherwise pull back to itself)
    list.scrollTo({ left: list.scrollLeft + item.getBoundingClientRect().left - list.getBoundingClientRect().left, behavior: lessMotion() ? 'auto' : 'smooth' });
  }, [slides.length]);
  useEffect(() => {
    if (!playing || hovered || focused) return undefined;
    const timer = window.setInterval(() => { if (!document.hidden) go(aim.current + 1); }, SLIDE_SECONDS * 1000);
    return () => window.clearInterval(timer);
  }, [playing, hovered, focused, go]);
  /** the visitor moves the slider: from here on it is theirs */
  const byHand = (index: number) => {
    setPlaying(false);
    go(index);
  };
  // the marks and the play control sit on a shade that fades to the bare photo: their focus ring is two bands, navy in
  // the gap next to the control and the page colour outside it, so one of them shows on navy and on a white photo alike
  const round = 'inline-flex size-11 items-center justify-center focus-visible:outline-background focus-visible:shadow-[0_0_0_2px_var(--primary)]';
  // each slide's mark is the brand book's single diamond, in the ink that stands on the ground under it (light on the
  // navy shade, navy on the light row of a «split» slider)
  const marks = (onLight: boolean) => slides.map((_, index) => (
    <button key={index} type="button" aria-label={`اسلاید ${faNumber(index + 1)}`} aria-current={index === current ? 'true' : undefined} onClick={() => byHand(index)} className={round}>
      <span className={`block rotate-45 ${index === current ? `size-2.5 ${onLight ? 'bg-primary' : 'bg-primary-foreground'}` : `size-2 ${onLight ? 'bg-primary/50' : 'bg-primary-foreground/50'}`}`} />
    </button>
  ));
  // a phone has the swipe and the dots; the arrows come from 640 px
  const arrow = 'absolute top-1/2 z-10 hidden size-11 -translate-y-1/2 items-center justify-center rounded-control bg-card/90 text-foreground shadow hover:bg-card sm:inline-flex';
  return (
    <>
    <section
      aria-roledescription="carousel" aria-label="اسلایدهای صفحهٔ اصلی" className="relative border-b border-border bg-muted" data-home-part="slider" data-slider-layout={split ? layout : undefined}
      onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(true); }} onPointerLeave={() => setHovered(false)}
      // the focus a keyboard brings: a tap or a click on a slide (which focuses the row) holds nothing, and lifts the
      // hold of a keyboard focus that was inside (this fires on every move of the focus within the slider)
      onFocus={event => setFocused((event.target as HTMLElement).matches(':focus-visible'))} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
    >
      {/* first among the slider's controls, so a keyboard reaches it before the slides; pressing «پخش» starts it though the focus is on the button */}
      {many && ready && !calm ? (
        <button
          type="button" className={`${round} absolute bottom-0 left-1 z-20 rounded-control bg-primary/70 text-primary-foreground`} aria-label={playing ? 'ایستادن اسلایدها' : 'پخش خودکار اسلایدها'}
          onClick={() => { setPlaying(!playing); setFocused(false); }}
        >
          {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
        </button>
      ) : null}
      <div
        ref={track} role="group" aria-label="اسلایدها" className="scrollbar-none flex snap-x snap-mandatory overflow-x-auto" tabIndex={many ? 0 : undefined}
        // moved by the visitor (a swipe along the row, the arrow keys on it): from here on it is theirs
        // one finger alone (a pinch is not a swipe), followed from where it came down
        onTouchStart={(event) => { const at = event.touches.length === 1 ? event.touches[0] : null; touchFrom.current = at ? { x: at.clientX, y: at.clientY } : null; }}
        onTouchMove={(event) => {
          const [at, from] = [event.touches[0], touchFrom.current];
          if (event.touches.length !== 1 || !at || !from) return;
          // a finger moving along the row, not one scrolling the page past it or resting on it
          if (isRowSwipe(from, { x: at.clientX, y: at.clientY })) setPlaying(false);
        }}
        onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') setPlaying(false); }}
      >
        {slides.map((slide, index) => {
          const Title = heading && index === 0 ? 'h1' : 'p';
          const label = many ? `${faNumber(index + 1)} از ${faNumber(slides.length)}` : undefined;
          if (split) {
            return (
              // one height for every slide (the row's tallest), the halves side by side from 768 px
              <div key={index} data-slide={index} role="group" aria-roledescription="slide" aria-label={label} className="flex w-full shrink-0 snap-start flex-col md:grid md:grid-cols-2">
                <SplitSlide slide={slide} Title={Title} eager={index === 0} />
              </div>
            );
          }
          // brand redesign: every slide's title is set in Doran (24px and up), not only the one that is the page's h1
          return (
            // one box for every slide; words too long for it make the box (and with it the whole row) taller, never cut
            <div
              key={index} data-slide={index} role="group" aria-roledescription="slide" aria-label={label}
              className="relative flex min-h-[min(125vw,78vh)] w-full shrink-0 snap-start items-end sm:min-h-[min(37.5vw,78vh)] landscape:min-h-[min(37.5vw,78vh)]"
            >
              <WideImage image={slide.image} mobile={slide.mobileImage} eager={index === 0} fill />
              {slide.kicker || slide.title || slide.text || slide.buttonLabel ? (
                // brand redesign piece E: the words sit on a navy ground (the brand book's dark ground) in mist, never black and
                // white; the fade is only above them, so no line of text ever stands on its light end over a white photo
                <div className="relative w-full text-primary-foreground">
                  <div aria-hidden className="h-12 bg-gradient-to-t from-primary/80 to-transparent lg:h-16" />
                  <div data-tone="deep" className={`bg-primary/80 px-4 sm:px-16 ${many ? 'pb-12 lg:pb-14' : 'pb-6 lg:pb-10'}`}>
                    <div className="mx-auto max-w-7xl">
                      {slide.kicker ? <p className="mb-2 text-base font-bold break-words">{slide.kicker}</p> : null}
                      {slide.title ? <Title className="line-clamp-3 max-w-2xl font-heading text-2xl font-extrabold leading-tight text-balance break-words sm:line-clamp-2 sm:text-4xl lg:text-5xl">{slide.title}</Title> : null}
                      {slide.text ? <p className="mt-2 line-clamp-3 max-w-xl leading-8 break-words sm:line-clamp-2 lg:mt-3 lg:text-lg">{slide.text}</p> : null}
                      {slide.buttonLabel ? (
                        <SlideLink slide={slide} className="mt-4 inline-flex min-h-12 max-w-full items-center gap-2 rounded-control bg-primary-foreground px-6 py-2 text-lg font-bold text-primary underline-offset-4 hover:underline">
                          <span className="min-w-0 [overflow-wrap:anywhere]">{slide.buttonLabel}</span><ArrowLeft className="size-5 shrink-0" aria-hidden />
                        </SlideLink>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {many && ready ? (
        <>
          <button type="button" className={`${arrow} right-3`} aria-label="اسلاید قبلی" onClick={() => byHand(aim.current - 1)}><ChevronRight className="size-6" aria-hidden /></button>
          <button type="button" className={`${arrow} left-3`} aria-label="اسلاید بعدی" onClick={() => byHand(aim.current + 1)}><ChevronLeft className="size-6" aria-hidden /></button>
          {/* a shade of their own, for a slide without words */}
          {split ? null : (
            <div data-tone="deep" className="absolute inset-x-0 bottom-0 z-10 flex justify-center bg-gradient-to-t from-primary/80 to-transparent">{marks(false)}</div>
          )}
        </>
      ) : null}
      {/* under a «split» slider the marks have a light row of their own, so they never stand on the words; the row is
          there before the script, so nothing under it moves when they come */}
      {split && many ? <div className="flex min-h-11 justify-center border-t border-border bg-muted">{ready ? marks(true) : null}</div> : null}
    </section>
    {shortcuts.length ? <Shortcuts shortcuts={shortcuts} /> : null}
    </>
  );
}

export function HomeBanner({ image, mobileImage, href, external }: { image: SitePageImage; mobileImage: SitePageImage | null; href: string; external: boolean }) {
  const picture = <WideImage image={image} mobile={mobileImage} eager={false} fill={false} />;
  return (
    <section className="mx-auto max-w-7xl px-4 pt-10 lg:px-8 lg:pt-16" data-home-part="banner">
      <div className="overflow-hidden rounded-surface border border-border">
        {href ? <SlideLink slide={{ href, external }} className="block">{picture}</SlideLink> : picture}
      </div>
    </section>
  );
}
