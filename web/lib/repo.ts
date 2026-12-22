/** Returns "owner/repo" for a GitHub repository link, or null if it is not one. */
export function parseRepo(input: string): string | null {
  const match = input
    .trim()
    .match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (!match || match[2] === "." || match[2] === "..") return null;
  return `${match[1]}/${match[2]}`;
}
