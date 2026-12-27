/** Read a JSON response with an idle timeout that resets on every chunk. */
export async function readJSON<T>(url: string, controller: AbortController): Promise<T> {
  const idle = () => window.setTimeout(() => controller.abort(), 10_000);
  let timer = idle();
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) { throw new Error(String(response.status)); }
    if (!response.body) { return JSON.parse(await response.text()) as T; }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let content = '';
    while (true) {
      clearTimeout(timer);
      timer = idle();
      const { done, value } = await reader.read();
      if (done) { break; }
      content += decoder.decode(value, { stream: true });
    }
    return JSON.parse(content + decoder.decode()) as T;
  } finally {
    clearTimeout(timer);
  }
}
