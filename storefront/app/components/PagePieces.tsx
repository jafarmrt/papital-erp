import { Link } from 'react-router';
import { usePageMediaPath } from '../lib/pageMedia';
import { isBlank, type SitePageImage } from '../lib/pages';

/**
 * v12 phase 10c: the small pieces every part of a page draws with (an image of the library, a button, a part's title),
 * moved out of `PageSections.tsx` unchanged by site design piece 12 so the parts drawn in their own files use the same.
 */
export function PageImg({ image, sizes, eager = false, className = '' }: { image: SitePageImage; sizes: string; eager?: boolean; className?: string }) {
  const mediaPath = usePageMediaPath();
  const width = image.width ?? 1600;
  return (
    <img
      src={mediaPath(image.sha256)}
      srcSet={image.thumb ? `${mediaPath(image.sha256, true)} 400w, ${mediaPath(image.sha256)} ${width}w` : undefined}
      sizes={image.thumb ? sizes : undefined}
      alt={image.alt}
      width={width}
      height={image.height ?? 1000}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : undefined}
      decoding="async"
      className={`h-auto max-w-full ${className}`}
    />
  );
}

/** A button of a page: a path of the site stays in the app; an outside address opens without telling it where the visitor came from */
export function PageButton({ label, href, deep }: { label: string; href: string; deep: boolean }) {
  if (isBlank(label) || !href) return null;
  const className = `inline-flex min-h-11 max-w-full items-center wrap-anywhere justify-center rounded-control px-6 py-2 text-center font-bold transition-colors duration-(--motion) ${
    // brand book 3.3: on a lapis section the button is milk-white with lapis words
    deep ? 'bg-primary-foreground text-primary hover:bg-primary-foreground/90' : 'bg-primary text-primary-foreground hover:bg-primary/90'}`;
  return href.startsWith('/')
    ? <Link to={href} className={className}>{label}</Link>
    : <a href={href} rel="noopener noreferrer" className={className}>{label}</a>;
}

export const Title = ({ children, lead = false }: { children: string; lead?: boolean }) => {
  if (isBlank(children)) return null;
  return lead
    ? <h1 className="text-3xl font-extrabold leading-tight text-balance break-words lg:text-5xl">{children}</h1>
    : <h2 className="text-2xl font-extrabold text-balance break-words lg:text-3xl">{children}</h2>;
};
