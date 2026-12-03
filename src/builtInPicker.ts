/**
 * The picker the chat uses when the host passes none. The SDK ships no native module of its own: it uses
 * Expo's pickers when the app has them (`expo-image-picker` for photos, `expo-document-picker` for files, both
 * optional peer dependencies) or `@react-native-documents/picker` for files. Without any of them there is no
 * built-in picker and the attach button stays hidden (pass your own `attachmentPicker`, see the README).
 * Both Expo pickers use the system Photo Picker and document picker, so no storage or photo permission is asked.
 * The files are checked against the agent's policy (type, size, count) by the chat, not here.
 */
import type { GiovChatAttachmentPicker, GiovChatPickedFile } from "./attachments";

type PickOptions = Parameters<GiovChatAttachmentPicker["pick"]>[0];

/** What the attach button can offer for the allowed types: photos when an image type is allowed, files for anything. */
export function pickerKinds(allowedTypes: string[]): { photos: boolean; files: boolean; photosOnly: boolean } {
  const photos = allowedTypes.some((type) => type.startsWith("image/"));
  const files = allowedTypes.length > 0;
  return { photos, files, photosOnly: photos && allowedTypes.every((type) => type.startsWith("image/")) };
}

const EXTENSION_TYPES: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  pdf: "application/pdf", txt: "text/plain", csv: "text/csv",
};

/** The MIME type a picker did not report, from the file's extension (empty when unknown: the policy then refuses it). */
export function guessMimeType(name: string): string {
  const extension = /\.([A-Za-z0-9]+)(?:\?.*)?$/.exec(name)?.[1]?.toLowerCase();
  return (extension && EXTENSION_TYPES[extension]) || "";
}

function nameFromUri(uri: string, fallback: string): string {
  const last = decodeURIComponent(uri.split("?")[0].split("/").pop() ?? "");
  return last || fallback;
}

type Asset = { uri: string; name?: string | null; fileName?: string | null; mimeType?: string | null; type?: string | null; size?: number | null; fileSize?: number | null; width?: number | null; height?: number | null };

/** One picker result as the chat's file shape; `fallbackName` names files the picker did not name. */
export function toPickedFile(asset: Asset, fallbackName: string): GiovChatPickedFile {
  const name = asset.name || asset.fileName || nameFromUri(asset.uri, fallbackName);
  const type = (asset.mimeType || (typeof asset.type === "string" && asset.type.includes("/") ? asset.type : "") || guessMimeType(name) || guessMimeType(asset.uri)).toLowerCase();
  const size = asset.size ?? asset.fileSize;
  const file: GiovChatPickedFile = { uri: asset.uri, name, type };
  if (typeof size === "number" && size >= 0) file.size = size;
  if (asset.width && asset.height) { file.width = asset.width; file.height = asset.height; }
  return file;
}

type ExpoImagePicker = { launchImageLibraryAsync(options: Record<string, unknown>): Promise<{ canceled: boolean; assets?: Asset[] | null }> };
type ExpoDocumentPicker = { getDocumentAsync(options: Record<string, unknown>): Promise<{ canceled: boolean; assets?: Asset[] | null }> };
type DocumentsPicker = { pick(options: Record<string, unknown>): Promise<Asset[]> };
type FileSystem = { cacheDirectory?: string | null; deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void> };

export interface PickerModules {
  imagePicker?: ExpoImagePicker | null;
  documentPicker?: ExpoDocumentPicker | null;
  documentsPicker?: DocumentsPicker | null;
  /** `expo-file-system`, when installed: lets the picker delete the cache copies it made. */
  fileSystem?: FileSystem | null;
}

/** Which of the optional libraries the app has. Metro treats a `require` in `try` as optional. */
export function loadPickerModules(): PickerModules {
  const modules: PickerModules = {};
  try { modules.imagePicker = require("expo-image-picker") as ExpoImagePicker; } catch { /* not installed */ }
  try { modules.documentPicker = require("expo-document-picker") as ExpoDocumentPicker; } catch { /* not installed */ }
  try { modules.documentsPicker = require("@react-native-documents/picker") as DocumentsPicker; } catch { /* not installed */ }
  try { modules.fileSystem = require("expo-file-system/legacy") as FileSystem; } catch {
    try { modules.fileSystem = require("expo-file-system") as FileSystem; } catch { /* not installed */ }
  }
  return modules;
}

declare const require: (id: string) => unknown;

export type PickerChoice = "photos" | "files";

/** Asks which source to use when both fit; resolves null when the visitor dismisses the menu. */
export type PickerChooser = () => Promise<PickerChoice | null>;

const canceled = (error: unknown) => {
  const code = (error as { code?: string } | null)?.code;
  return code === "OPERATION_CANCELED" || code === "ERR_CANCELED" || code === "DOCUMENT_PICKER_CANCELED";
};

/**
 * The built-in picker for the libraries available, or null when none are installed. `serves(allowedTypes)` is false
 * when the installed libraries cannot pick any of the allowed types (only the photo library, for documents), so the
 * chat draws no attach button that does nothing. `choose` runs only when photos and other files are both allowed and
 * both sources exist. The result is not cut to `maxFiles`: the chat says "up to N files" when a pick holds too many.
 */
export function createBuiltInPicker(modules: PickerModules, choose: PickerChooser): GiovChatAttachmentPicker | null {
  const photoSource = modules.imagePicker ?? null;
  const fileSource = modules.documentPicker ?? modules.documentsPicker ?? null;
  if (!photoSource && !fileSource) return null;
  const serves = (allowedTypes: string[]): boolean => {
    const kinds = pickerKinds(allowedTypes);
    return !!fileSource && kinds.files || !!photoSource && kinds.photos;
  };
  const fs = modules.fileSystem ?? null;

  const pickPhotos = async ({ maxFiles }: PickOptions): Promise<GiovChatPickedFile[]> => {
    const result = await photoSource!.launchImageLibraryAsync({
      mediaTypes: ["images"], allowsMultipleSelection: maxFiles > 1, selectionLimit: maxFiles, quality: 0.85,
    });
    return result.canceled ? [] : (result.assets ?? []).map((asset) => toPickedFile(asset, "photo.jpg"));
  };
  const pickFiles = async ({ allowedTypes }: PickOptions): Promise<GiovChatPickedFile[]> => {
    if (modules.documentPicker) {
      const result = await modules.documentPicker.getDocumentAsync({ type: allowedTypes, multiple: true, copyToCacheDirectory: true });
      return result.canceled ? [] : (result.assets ?? []).map((asset) => toPickedFile(asset, "file"));
    }
    try {
      const assets = await modules.documentsPicker!.pick({ type: allowedTypes, allowMultiple: true });
      return assets.map((asset) => toPickedFile(asset, "file"));
    } catch (error) {
      if (canceled(error)) return [];
      throw error;
    }
  };

  return {
    serves,
    async release(file) {
      // The document picker copies a file into the app's cache; the copy is of no use once the chat is done with it.
      try {
        const cache = fs?.cacheDirectory;
        if (fs && cache && file.uri.startsWith(cache)) await fs.deleteAsync(file.uri, { idempotent: true });
      } catch { /* best effort */ }
    },
    async pick(options) {
      const kinds = pickerKinds(options.allowedTypes);
      let choice: PickerChoice | null;
      if (kinds.photosOnly && photoSource) choice = "photos";
      else if (kinds.photos && kinds.files && photoSource && fileSource) choice = await choose();
      else choice = fileSource ? "files" : kinds.photos ? "photos" : null;
      if (!choice) return [];
      return choice === "photos" ? await pickPhotos(options) : await pickFiles(options);
    },
  };
}
