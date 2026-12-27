/** A missing control means the HTML and viewer script are from different builds. */
export function elements(root: HTMLElement) {
  return <T extends HTMLElement = HTMLElement>(id: string): T => {
    const element = root.querySelector<T>(`#${id}`);
    if (!element) { throw new Error(`Missing viewer control #${id}`); }
    return element;
  };
}
