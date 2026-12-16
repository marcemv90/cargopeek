// Router paths. Registry data only ever reaches a URL through here, as an
// encoded query value, so it can never change the path or scheme of a link.
export const imageLink = (ref: string, params: Record<string, string> = {}): string =>
  `/image?${new URLSearchParams({ ref, ...params })}`;
