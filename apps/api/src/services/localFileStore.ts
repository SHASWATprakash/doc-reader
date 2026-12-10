import { access, lstat, mkdir, unlink, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";

export type SupportedExtension = "pdf" | "txt" | "md";

const STORAGE_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|txt|md)$/;

export class LocalFileStore {
  private readonly rootDirectory: string;

  constructor(rootDirectory: string) {
    this.rootDirectory = path.resolve(rootDirectory);
  }

  async store(
    userId: string,
    versionId: string,
    extension: SupportedExtension,
    data: Buffer,
  ): Promise<string> {
    const storageKey = `${userId}/${versionId}.${extension}`;
    const targetPath = this.resolveStorageKey(storageKey);
    const userDirectory = path.dirname(targetPath);
    await mkdir(userDirectory, { recursive: true, mode: 0o700 });
    const directoryInfo = await lstat(userDirectory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
      throw new Error("Generated upload directory is not a regular directory.");
    }
    await writeFile(targetPath, data, { flag: "wx", mode: 0o600 });
    return storageKey;
  }

  async remove(storageKey: string): Promise<void> {
    const targetPath = this.resolveStorageKey(storageKey);
    try {
      await this.assertRegularParent(path.dirname(targetPath));
      await unlink(targetPath);
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") {
        return;
      }
      throw error;
    }
  }

  async exists(storageKey: string): Promise<boolean> {
    const targetPath = this.resolveStorageKey(storageKey);
    try {
      await this.assertRegularParent(path.dirname(targetPath));
      await access(targetPath, constants.F_OK);
      return true;
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") {
        return false;
      }
      throw error;
    }
  }

  private async assertRegularParent(directoryPath: string): Promise<void> {
    const directoryInfo = await lstat(directoryPath);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
      throw new Error("Generated upload directory is not a regular directory.");
    }
  }

  private resolveStorageKey(storageKey: string): string {
    if (!STORAGE_KEY_PATTERN.test(storageKey)) {
      throw new Error("Invalid generated storage key.");
    }
    const targetPath = path.resolve(this.rootDirectory, storageKey);
    const relativePath = path.relative(this.rootDirectory, targetPath);
    if (
      relativePath.startsWith(`..${path.sep}`) ||
      relativePath === ".." ||
      path.isAbsolute(relativePath)
    ) {
      throw new Error("Generated storage key escaped the upload directory.");
    }
    return targetPath;
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
