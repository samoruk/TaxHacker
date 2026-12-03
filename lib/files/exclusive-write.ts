import { FileHandle, mkdir, open, unlink } from "fs/promises"
import path from "path"

export type ExclusiveWrite = { status: "written" } | { status: "exists" } | { status: "failed"; removed: boolean }

// a file that is already gone is what the caller wanted; false only when the file may still be there
export async function removeOwnFile(fullPath: string): Promise<boolean> {
  try {
    await unlink(fullPath)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true
    console.error("Failed to remove a file:", error)
    return false
  }
}

// "wx" never opens a file someone else created, so a failed write only ever removes bytes this call wrote
export async function writeFileExclusive(fullPath: string, bytes: Buffer): Promise<ExclusiveWrite> {
  let handle: FileHandle
  try {
    await mkdir(path.dirname(fullPath), { recursive: true })
  } catch (error) {
    // windows answers EEXIST when a file blocks the folder, which is not the target existing
    console.error("Failed to create a folder:", error)
    return { status: "failed", removed: true }
  }
  try {
    handle = await open(fullPath, "wx")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return { status: "exists" }
    console.error("Failed to create a file:", error)
    return { status: "failed", removed: true }
  }
  try {
    await handle.writeFile(bytes)
    await handle.close()
    return { status: "written" }
  } catch (error) {
    console.error("Failed to write a file:", error)
    await handle.close().catch(() => undefined)
    return { status: "failed", removed: await removeOwnFile(fullPath) }
  }
}
