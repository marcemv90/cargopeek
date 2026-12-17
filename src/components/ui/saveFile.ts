// Gives the browser a file to save, from text built in the page. Nothing is sent
// anywhere: the file is a blob URL that lives for a moment.
export function saveFile(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // The download has started by then; the URL is not needed again.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
