const OWNER = "([a-z\\d](?:[a-z\\d-]{0,38}))";
const NAME = "([\\w.-]+?)(?:\\.git)?";
const FORMS = [
  new RegExp(`^(?:https?://)?(?:www\\.)?github\\.com/${OWNER}/${NAME}(?:[/?#].*)?$`, "i"),
  // What GitHub's own copy button gives for SSH
  new RegExp(`^(?:ssh://)?git@github\\.com[:/]${OWNER}/${NAME}$`, "i"),
  new RegExp(`^${OWNER}/${NAME}$`, "i"),
];

/** Returns "owner/repo" for a GitHub repository link or name, or null if it is not one. */
export function parseRepo(input: string): string | null {
  const match = FORMS.map((form) => input.trim().match(form)).find(Boolean);
  if (!match || match[2] === "." || match[2] === "..") return null;
  return `${match[1]}/${match[2]}`;
}
