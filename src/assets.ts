let base: string | undefined;

/** Where the `vendor` folder is served from. Default: `vendor/` next to the page. */
export function configure(options: { assetsUrl: string }): void {
  base = options.assetsUrl.replace(/\/?$/, "/");
}

export const asset = (path: string): string => new URL(path, new URL(base ?? "vendor/", document.baseURI)).href;
