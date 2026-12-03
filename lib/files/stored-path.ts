import path from "path"

export const REPORTS_DIRECTORY_NAME = "reports"

export type StoredFileLocation = { ok: true; fullPath: string } | { ok: false; reason: "outside" | "reserved" }

// a File row may point anywhere below the user's folder except the reports subtree, which only Report rows own
export function locateStoredFile(
  uploadsDirectory: string,
  storedPath: string,
  platformPath: path.PlatformPath = path
): StoredFileLocation {
  const directory = platformPath.resolve(uploadsDirectory)
  const fullPath = platformPath.resolve(directory, platformPath.normalize(String(storedPath ?? "")))
  if (!fullPath.startsWith(directory + platformPath.sep)) return { ok: false, reason: "outside" }
  const top = platformPath.relative(directory, fullPath).split(platformPath.sep)[0]
  // windows ignores case and trailing dots or spaces, so "Reports." is the same folder there
  if (top.replace(/[. ]+$/, "").toLowerCase() === REPORTS_DIRECTORY_NAME) return { ok: false, reason: "reserved" }
  return { ok: true, fullPath }
}
