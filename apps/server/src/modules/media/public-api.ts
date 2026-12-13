/** Public API of the media module (module-boundary rule). */
export { createMediaService, isValidMediaId } from './service.js';
export { IMAGE_MIMES, VIDEO_MIMES, IMAGE_MAX_BYTES, VIDEO_MAX_BYTES, sniffMime, kindOfMime, validateUpload, storagePathFor } from './storage.js';
export type { MediaService, MediaServiceOptions } from "./service.js";
