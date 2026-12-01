/** A visitor who asked their device for less motion: nothing glides for them (false on the server) */
export const lessMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
