/**
 * What a person reads of an element: the text of its children too (a code has an element of its own, `CodeText`), without
 * the direction marks of `codeInText`. The smallest element that reads so is the one found.
 */
const read = (element: Element) => (element.textContent ?? '').replace(/[\u2066\u2069]/g, '').replace(/\s+/g, ' ').trim();

export function shown(text: string | RegExp) {
  const fits = (element: Element) => (typeof text === 'string' ? read(element) === text : text.test(read(element)));
  return (_: string, element: Element | null) => element !== null && fits(element) && ![...element.children].some(fits);
}
